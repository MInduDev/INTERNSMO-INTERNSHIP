import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { TenantContextService } from '../../common/tenant-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { SearchCategory, UnifiedSearchQueryDto } from './search.dto';

export interface SearchResultItem {
  id: string;
  type: 'PATIENT' | 'DOCTOR' | 'MEDICINE';
  title: string;
  subtitle: string;
  metadata?: Record<string, unknown>;
}

export interface UnifiedSearchResponse {
  query: string;
  category: SearchCategory;
  page: number;
  pageSize: number;
  total: number;
  items: SearchResultItem[];
}

type SearchGroup = {
  count(): Promise<number>;
  fetch(skip: number, take: number): Promise<SearchResultItem[]>;
};

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async search(actor: AuthenticatedActor, query: UnifiedSearchQueryDto): Promise<UnifiedSearchResponse> {
    const q = query.q?.trim() ?? '';
    if (!q) throw new BadRequestException({ code: 'QUERY_REQUIRED', message: 'Search term cannot be empty' });

    const requestedPage = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const category = query.category ?? SearchCategory.ALL;
    const canSeePatients: UserRole[] = [UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE, UserRole.HOSPITAL_ADMIN];
    const canSeeDoctors: UserRole[] = [UserRole.HOSPITAL_ADMIN, UserRole.DOCTOR, UserRole.NURSE, UserRole.RECEPTIONIST, UserRole.PATIENT];
    const canSeeMedicines: UserRole[] = [UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.NURSE];
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(q);

    return this.tenantContext.runAsHospital(actor, actor.hospitalId, undefined, undefined, async () => {
      const groups: SearchGroup[] = [];
      // Preserve a deterministic category order so ALL-category pages have a stable cursor.
      if (canSeePatients.includes(actor.role) && (category === SearchCategory.ALL || category === SearchCategory.PATIENTS)) {
        const where: Prisma.PatientWhereInput = {
          hospitalId: actor.hospitalId,
          deletedAt: null,
          OR: [
            ...(isUUID ? [{ id: q }] : []),
            { user: { firstName: { contains: q, mode: 'insensitive' } } },
            { user: { lastName: { contains: q, mode: 'insensitive' } } },
            { user: { emailNormalized: { contains: q.toLowerCase() } } },
          ],
        };
        groups.push({
          count: () => this.prisma.patient.count({ where }),
          fetch: async (skip, take) => (await this.prisma.patient.findMany({
            where,
            select: { id: true, user: { select: { firstName: true, lastName: true, email: true } } },
            orderBy: [{ user: { firstName: 'asc' } }, { user: { lastName: 'asc' } }, { id: 'asc' }],
            skip,
            take,
          })).map((patient) => ({
            id: patient.id,
            type: 'PATIENT',
            title: `${patient.user.firstName} ${patient.user.lastName}`,
            subtitle: `ID: ${patient.id.slice(0, 8)}... | ${patient.user.email}`,
          })),
        });
      }

      if (canSeeDoctors.includes(actor.role) && (category === SearchCategory.ALL || category === SearchCategory.DOCTORS)) {
        const where: Prisma.DoctorWhereInput = {
          hospitalId: actor.hospitalId,
          isActive: true,
          deletedAt: null,
          OR: [
            { specialization: { contains: q, mode: 'insensitive' } },
            { user: { firstName: { contains: q, mode: 'insensitive' } } },
            { user: { lastName: { contains: q, mode: 'insensitive' } } },
          ],
        };
        groups.push({
          count: () => this.prisma.doctor.count({ where }),
          fetch: async (skip, take) => (await this.prisma.doctor.findMany({
            where,
            select: {
              id: true,
              specialization: true,
              user: { select: { firstName: true, lastName: true } },
              doctorDepartments: { select: { department: { select: { name: true } } } },
            },
            orderBy: [{ user: { firstName: 'asc' } }, { user: { lastName: 'asc' } }, { id: 'asc' }],
            skip,
            take,
          })).map((doctor) => {
            const departments = doctor.doctorDepartments.map((entry) => entry.department.name).join(', ');
            return {
              id: doctor.id,
              type: 'DOCTOR',
              title: `Dr. ${doctor.user.firstName} ${doctor.user.lastName}`,
              subtitle: `${doctor.specialization}${departments ? ` | ${departments}` : ''}`,
            };
          }),
        });
      }

      if (canSeeMedicines.includes(actor.role) && (category === SearchCategory.ALL || category === SearchCategory.MEDICINES)) {
        const where: Prisma.MedicineWhereInput = {
          hospitalId: actor.hospitalId,
          isActive: true,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { searchName: { contains: q, mode: 'insensitive' } },
          ],
        };
        groups.push({
          count: () => this.prisma.medicine.count({ where }),
          fetch: async (skip, take) => (await this.prisma.medicine.findMany({
            where,
            select: { id: true, name: true, form: true, strength: true, stockUnit: true },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
            skip,
            take,
          })).map((medicine) => ({
            id: medicine.id,
            type: 'MEDICINE',
            title: medicine.name,
            subtitle: `${medicine.form} | ${medicine.strength}`,
            metadata: { stockUnit: medicine.stockUnit },
          })),
        });
      }

      const counts = await Promise.all(groups.map((group) => group.count()));
      const total = counts.reduce((sum, count) => sum + count, 0);
      const totalPages = Math.ceil(total / pageSize);
      const page = totalPages > 0 ? Math.min(requestedPage, totalPages) : 1;
      const offset = (page - 1) * pageSize;
      const end = offset + pageSize;
      let groupOffset = 0;
      const slices = groups.map((group, index) => {
        const start = groupOffset;
        const stop = start + counts[index];
        groupOffset = stop;
        const sliceStart = Math.max(offset, start);
        const sliceEnd = Math.min(end, stop);
        return { group, skip: sliceStart - start, take: Math.max(0, sliceEnd - sliceStart) };
      });
      const results = await Promise.all(slices.map(({ group, skip, take }) => take ? group.fetch(skip, take) : Promise.resolve([])));

      return { query: q, category, page, pageSize, total, items: results.flat() };
    });
  }
}
