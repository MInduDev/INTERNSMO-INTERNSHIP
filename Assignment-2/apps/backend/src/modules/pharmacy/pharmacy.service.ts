import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InventoryMovementType, NotificationChannel, NotificationEventType, Prisma, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuthenticatedActor } from '../../common/auth-types';
import { TenantContextService } from '../../common/tenant-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateMedicineDto, DispensePrescriptionDto, PharmacySearchQueryDto, QuarantineStockDto, ReceiveMedicineBatchDto, ReleaseQuarantineDto, StockAdjustmentDto, UpdateMedicineDto, WriteOffStockDto } from './pharmacy.dto';

type Tx = Prisma.TransactionClient;

@Injectable()
export class PharmacyService {
  constructor(private readonly prisma: PrismaService, private readonly tenantContext: TenantContextService) {}

  private assertPharmacist(actor: AuthenticatedActor): void {
    if (actor.role !== UserRole.PHARMACIST) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Pharmacists may perform pharmacy inventory operations' });
  }

  private assertCatalogueReader(actor: AuthenticatedActor): void {
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.PHARMACIST) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Doctors and Pharmacists may access the medicine catalogue' });
    }
  }

  async createMedicine(actor: AuthenticatedActor, dto: CreateMedicineDto, ip: string, requestId: string) {
    this.assertPharmacist(actor);
    const name = dto.name.trim();
    const stockUnit = dto.stockUnit.trim();
    if (!name || !stockUnit) throw new BadRequestException({ code: 'INVALID_MEDICINE', message: 'Medicine name and stock unit are required' });
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const existing = await tx.medicine.findFirst({ where: { searchName: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') } });
        if (existing) throw new ConflictException({ code: 'DUPLICATE_MEDICINE', message: 'A medicine with this name already exists in the hospital catalogue' });
        const medicine = await tx.medicine.create({ data: {
          hospitalId: actor.hospitalId,
          name,
          searchName: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
          form: dto.form,
          strength: dto.strength?.trim() || null,
          stockUnit,
          reorderLevel: dto.reorderLevel,
          isActive: dto.isActive ?? true,
        } });
        await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'Medicine', targetId: medicine.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return medicine;
      }),
    );
  }

  async updateMedicine(actor: AuthenticatedActor, id: string, dto: UpdateMedicineDto, ip: string, requestId: string) {
    this.assertPharmacist(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const medicine = await tx.medicine.findFirst({ where: { id } });
        if (!medicine) throw new NotFoundException({ code: 'MEDICINE_NOT_FOUND', message: 'Medicine was not found' });
        const data: Prisma.MedicineUpdateInput = {};
        if (dto.name !== undefined) {
          const name = dto.name.trim();
          if (!name) throw new BadRequestException({ code: 'INVALID_MEDICINE', message: 'Medicine name is required' });
          const searchName = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
          const duplicate = await tx.medicine.findFirst({ where: { searchName, NOT: { id } } });
          if (duplicate) throw new ConflictException({ code: 'DUPLICATE_MEDICINE', message: 'A medicine with this name already exists in the hospital catalogue' });
          data.name = name;
          data.searchName = searchName;
        }
        if (dto.form !== undefined) data.form = dto.form;
        if (dto.strength !== undefined) data.strength = dto.strength.trim() || null;
        if (dto.stockUnit !== undefined) {
          const stockUnit = dto.stockUnit.trim();
          if (!stockUnit) throw new BadRequestException({ code: 'INVALID_MEDICINE', message: 'Stock unit is required' });
          data.stockUnit = stockUnit;
        }
        if (dto.reorderLevel !== undefined) data.reorderLevel = dto.reorderLevel;
        if (dto.isActive !== undefined) data.isActive = dto.isActive;
        const updated = await tx.medicine.update({ where: { id }, data });
        await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'Medicine', targetId: id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return updated;
      }),
    );
  }

  async getMedicine(actor: AuthenticatedActor, id: string) {
    this.assertCatalogueReader(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, '', '', async () => {
      const medicine = await this.prisma.medicine.findFirst({
        where: { id },
        include: {
          batches: { orderBy: [{ expiresOn: 'asc' }, { firstReceivedAt: 'asc' }, { id: 'asc' }], include: { movements: { orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], take: 100 } } },
        },
      });
      if (!medicine) throw new NotFoundException({ code: 'MEDICINE_NOT_FOUND', message: 'Medicine was not found' });
      return medicine;
    });
  }

  async searchMedicines(actor: AuthenticatedActor, query: PharmacySearchQueryDto) {
    this.assertCatalogueReader(actor);
    const now = new Date();
    const where: Prisma.MedicineWhereInput = { isActive: true };
    if (query.search?.trim()) {
      const search = query.search.trim();
      where.OR = [{ name: { contains: search, mode: 'insensitive' } }, { searchName: { contains: search, mode: 'insensitive' } }];
    }
    const [total, items] = await Promise.all([
      this.prisma.medicine.count({ where }),
      this.prisma.medicine.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          batches: {
            where: { expiresOn: { gt: now }, quantityOnHand: { gt: 0 } },
            orderBy: [{ expiresOn: 'asc' }, { firstReceivedAt: 'asc' }, { id: 'asc' }],
          },
        },
      }),
    ]);
    return { items, page: query.page, pageSize: query.pageSize, total };
  }

  async receiveBatch(actor: AuthenticatedActor, dto: ReceiveMedicineBatchDto, ip: string, requestId: string) {
    this.assertPharmacist(actor);
    const batchNumber = dto.batchNumber.trim();
    if (!batchNumber) throw new BadRequestException({ code: 'INVALID_BATCH', message: 'Batch number is required' });
    const manufacturedOn = new Date(`${dto.manufacturedOn}T00:00:00.000Z`);
    const expiresOn = new Date(`${dto.expiresOn}T00:00:00.000Z`);
    if (Number.isNaN(manufacturedOn.getTime()) || Number.isNaN(expiresOn.getTime()) || manufacturedOn > expiresOn) {
      throw new BadRequestException({ code: 'INVALID_BATCH_DATES', message: 'Manufacture date must precede expiry date' });
    }
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const medicine = await tx.medicine.findFirst({ where: { id: dto.medicineId, isActive: true } });
        if (!medicine) throw new NotFoundException({ code: 'MEDICINE_NOT_FOUND', message: 'The active medicine was not found' });
        const hospital = await tx.hospital.findFirst({ where: { id: actor.hospitalId }, select: { timezone: true } });
        if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });
        const localToday = new Date().toLocaleDateString('en-CA', { timeZone: hospital.timezone });
        if (expiresOn <= new Date(`${localToday}T00:00:00.000Z`)) {
          throw new BadRequestException({ code: 'INVALID_BATCH_EXPIRY', message: 'A received batch must not already be expired' });
        }
        const existing = await tx.medicineBatch.findFirst({ where: { medicineId: medicine.id, batchNumber } });
        if (existing) throw new ConflictException({ code: 'DUPLICATE_BATCH', message: 'A batch with this number already exists for the medicine' });
        const idempotencyKey = dto.idempotencyKey ?? randomUUID();
        const previous = await tx.inventoryMovement.findFirst({ where: { idempotencyKey }, include: { batch: true } });
        if (previous) {
          if (previous.movementType !== InventoryMovementType.RECEIPT
            || previous.batch.medicineId !== medicine.id
            || previous.batch.batchNumber !== batchNumber
            || Number(previous.availableDelta) !== dto.quantity) {
            throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSE', message: 'The idempotency key was already used for a different stock operation' });
          }
          return { batch: previous.batch, movement: previous, idempotent: true };
        }
        const batch = await tx.medicineBatch.create({ data: {
          hospitalId: actor.hospitalId,
          medicineId: medicine.id,
          batchNumber,
          manufacturedOn,
          expiresOn,
          firstReceivedAt: new Date(),
          quantityOnHand: 0,
          quantityQuarantined: 0,
          unitCost: dto.unitCost,
          mrp: dto.mrp,
        } });
        const movement = await tx.inventoryMovement.create({ data: {
          hospitalId: actor.hospitalId,
          batchId: batch.id,
          actorUserId: actor.userId,
          movementType: InventoryMovementType.RECEIPT,
          availableDelta: dto.quantity,
          quarantinedDelta: 0,
          reason: 'Stock receipt',
          idempotencyKey,
          occurredAt: new Date(),
        } });
        await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'InventoryMovement', targetId: movement.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        await this.createLowStockNotificationIfNeeded(tx, actor.hospitalId, batch.id);
        return { batch, movement };
      }),
    );
  }

  async adjustStock(actor: AuthenticatedActor, batchId: string, dto: StockAdjustmentDto, ip: string, requestId: string) {
    this.assertPharmacist(actor);
    if (dto.quantityDelta === 0) throw new BadRequestException({ code: 'INVALID_ADJUSTMENT', message: 'Adjustment quantity must be non-zero' });
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException({ code: 'INVALID_ADJUSTMENT', message: 'Adjustment reason is required' });
    return this.moveStock(actor, batchId, dto.idempotencyKey, {
      movementType: InventoryMovementType.ADJUSTMENT,
      availableDelta: dto.quantityDelta,
      quarantinedDelta: 0,
      reason,
    }, ip, requestId);
  }

  async quarantineExpired(actor: AuthenticatedActor, batchId: string, dto: QuarantineStockDto, ip: string, requestId: string) {
    this.assertPharmacist(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const batch = await tx.medicineBatch.findFirst({ where: { id: batchId } });
        if (!batch) throw new NotFoundException({ code: 'BATCH_NOT_FOUND', message: 'Medicine batch was not found' });
        const hospital = await tx.hospital.findFirst({ where: { id: actor.hospitalId }, select: { timezone: true } });
        if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });
        const today = new Date().toLocaleDateString('en-CA', { timeZone: hospital.timezone });
        if (batch.expiresOn >= new Date(`${today}T00:00:00.000Z`)) throw new ConflictException({ code: 'BATCH_NOT_EXPIRED', message: 'Only expired stock may be quarantined' });
        if (Number(batch.quantityOnHand) <= 0) throw new ConflictException({ code: 'NO_AVAILABLE_STOCK', message: 'The batch has no available stock to quarantine' });
        return this.createMovementAndAudit(tx, actor, batch, InventoryMovementType.QUARANTINE, { availableDelta: -Number(batch.quantityOnHand), quarantinedDelta: Number(batch.quantityOnHand), reason: dto.reason?.trim() || 'Expired stock quarantine', idempotencyKey: dto.idempotencyKey }, ip, requestId);
      }),
    );
  }

  async releaseQuarantine(actor: AuthenticatedActor, batchId: string, dto: ReleaseQuarantineDto, ip: string, requestId: string) {
    this.assertPharmacist(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const batch = await tx.medicineBatch.findFirst({ where: { id: batchId } });
        if (!batch) throw new NotFoundException({ code: 'BATCH_NOT_FOUND', message: 'Medicine batch was not found' });
        if (Number(batch.quantityQuarantined) <= 0) throw new ConflictException({ code: 'NO_QUARANTINED_STOCK', message: 'The batch has no quarantined stock' });
        return this.moveStockInTx(tx, actor, batch, dto.idempotencyKey, {
          movementType: InventoryMovementType.RELEASE_FROM_QUARANTINE,
          availableDelta: Number(batch.quantityQuarantined),
          quarantinedDelta: -Number(batch.quantityQuarantined),
          reason: dto.reason,
        }, ip, requestId);
      }),
    );
  }

  async writeOff(actor: AuthenticatedActor, batchId: string, dto: WriteOffStockDto, ip: string, requestId: string) {
    this.assertPharmacist(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const batch = await tx.medicineBatch.findFirst({ where: { id: batchId } });
        if (!batch) throw new NotFoundException({ code: 'BATCH_NOT_FOUND', message: 'Medicine batch was not found' });
        if (Number(batch.quantityQuarantined) <= 0) throw new ConflictException({ code: 'NO_QUARANTINED_STOCK', message: 'Only quarantined stock can be written off' });
        return this.moveStockInTx(tx, actor, batch, dto.idempotencyKey, {
          movementType: InventoryMovementType.WRITE_OFF,
          availableDelta: 0,
          quarantinedDelta: -Number(batch.quantityQuarantined),
          reason: dto.reason,
        }, ip, requestId);
      }),
    );
  }

  private async moveStock(actor: AuthenticatedActor, batchId: string, idempotencyKey: string | undefined, movement: { movementType: InventoryMovementType; availableDelta: number; quarantinedDelta: number; reason: string }, ip: string, requestId: string) {
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const batch = await tx.medicineBatch.findFirst({ where: { id: batchId } });
        if (!batch) throw new NotFoundException({ code: 'BATCH_NOT_FOUND', message: 'Medicine batch was not found' });
        return this.moveStockInTx(tx, actor, batch, idempotencyKey, movement, ip, requestId);
      }),
    );
  }

  private async moveStockInTx(tx: Tx, actor: AuthenticatedActor, batch: { id: string; expiresOn: Date; quantityOnHand: Prisma.Decimal; quantityQuarantined: Prisma.Decimal }, idempotencyKey: string | undefined, movement: { movementType: InventoryMovementType; availableDelta: number; quarantinedDelta: number; reason: string }, ip: string, requestId: string) {
    if (idempotencyKey) {
      const previous = await tx.inventoryMovement.findFirst({ where: { idempotencyKey } });
      if (previous) {
        if (previous.batchId !== batch.id
          || previous.movementType !== movement.movementType
          || Number(previous.availableDelta) !== movement.availableDelta
          || Number(previous.quarantinedDelta) !== movement.quarantinedDelta
          || previous.reason !== movement.reason) {
          throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSE', message: 'The idempotency key was already used for a different stock operation' });
        }
        return { batch, movement: previous, idempotent: true };
      }
    }
    const created = await tx.inventoryMovement.create({ data: {
      hospitalId: actor.hospitalId,
      batchId: batch.id,
      actorUserId: actor.userId,
      movementType: movement.movementType,
      availableDelta: movement.availableDelta,
      quarantinedDelta: movement.quarantinedDelta,
      reason: movement.reason,
      idempotencyKey: idempotencyKey ?? randomUUID(),
      occurredAt: new Date(),
    } });
    await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'InventoryMovement', targetId: created.id, ipAddress: ip, requestId, occurredAt: new Date() } });
    await this.createLowStockNotificationIfNeeded(tx, actor.hospitalId, batch.id);
    return { batch, movement: created, idempotent: false };
  }

  private async createMovementAndAudit(tx: Tx, actor: AuthenticatedActor, batch: { id: string }, movementType: InventoryMovementType, movement: { availableDelta: number; quarantinedDelta: number; reason: string; idempotencyKey?: string }, ip: string, requestId: string) {
    if (movement.idempotencyKey) {
      const previous = await tx.inventoryMovement.findFirst({ where: { idempotencyKey: movement.idempotencyKey } });
      if (previous) {
        if (previous.batchId !== batch.id
          || previous.movementType !== movementType
          || Number(previous.availableDelta) !== movement.availableDelta
          || Number(previous.quarantinedDelta) !== movement.quarantinedDelta
          || previous.reason !== movement.reason) {
          throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSE', message: 'The idempotency key was already used for a different stock operation' });
        }
        return { batch, movement: previous, idempotent: true };
      }
    }
    const created = await tx.inventoryMovement.create({ data: {
      hospitalId: actor.hospitalId,
      batchId: batch.id,
      actorUserId: actor.userId,
      movementType,
      availableDelta: movement.availableDelta,
      quarantinedDelta: movement.quarantinedDelta,
      reason: movement.reason,
      idempotencyKey: movement.idempotencyKey ?? randomUUID(),
      occurredAt: new Date(),
    } });
    await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'InventoryMovement', targetId: created.id, ipAddress: ip, requestId, occurredAt: new Date() } });
    await this.createLowStockNotificationIfNeeded(tx, actor.hospitalId, batch.id);
    return { batch, movement: created, idempotent: false };
  }

  private async createLowStockNotificationIfNeeded(tx: Tx, hospitalId: string, batchId: string): Promise<void> {
    const batch = await tx.medicineBatch.findFirst({
      where: { id: batchId },
      include: { medicine: true, hospital: true },
    });
    if (!batch) return;
    const localToday = new Date().toLocaleDateString('en-CA', { timeZone: batch.hospital.timezone });
    const batches = await tx.medicineBatch.findMany({
      where: { medicineId: batch.medicineId, expiresOn: { gt: new Date(`${localToday}T00:00:00.000Z`) } },
      select: { quantityOnHand: true },
    });
    const available = batches.reduce((sum, row) => sum + Number(row.quantityOnHand), 0);
    if (available > Number(batch.medicine.reorderLevel)) return;
    const recipients = await tx.user.findMany({
      where: { hospitalId, isActive: true, role: { in: [UserRole.PHARMACIST, UserRole.HOSPITAL_ADMIN] } },
      select: { id: true },
    });
    for (const recipient of recipients) {
      const existing = await tx.notification.findFirst({
        where: { hospitalId, recipientUserId: recipient.id, eventType: NotificationEventType.LOW_STOCK, medicineBatchId: batch.id },
        select: { id: true },
      });
      if (!existing) {
        const notification = await tx.notification.create({
          data: {
            hospitalId,
            recipientUserId: recipient.id,
            eventType: NotificationEventType.LOW_STOCK,
            idempotencyKey: `low-stock:${batch.id}:${recipient.id}`,
            medicineBatchId: batch.id,
          },
        });
        const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
        await tx.notificationDelivery.createMany({
          data: [
            { hospitalId, notificationId: notification.id, channel: NotificationChannel.IN_APP, expiresAt },
            { hospitalId, notificationId: notification.id, channel: NotificationChannel.EMAIL, expiresAt },
          ],
          skipDuplicates: true,
        });
      }
    }
  }

  async dispensePrescription(actor: AuthenticatedActor, prescriptionId: string, dto: DispensePrescriptionDto, ip: string, requestId: string) {
    this.assertPharmacist(actor);
    const itemIds = dto.items.map((item) => item.prescriptionItemId);
    if (new Set(itemIds).size !== itemIds.length) throw new BadRequestException({ code: 'DUPLICATE_PRESCRIPTION_ITEM', message: 'Each prescription item may be supplied only once' });
    try {
      return await this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
        this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const prescription = await tx.prescription.findFirst({
          where: { id: prescriptionId },
          include: { items: { include: { medicine: true }, orderBy: { lineNumber: 'asc' } }, patient: true },
        });
        if (!prescription) throw new NotFoundException({ code: 'PRESCRIPTION_NOT_FOUND', message: 'Prescription was not found' });
        if (!prescription.signedAt) throw new ConflictException({ code: 'PRESCRIPTION_NOT_SIGNED', message: 'Only signed prescriptions may be dispensed' });

        const expectedIds = prescription.items.map((item) => item.id).sort();
        const suppliedIds = [...itemIds].sort();
        if (expectedIds.length !== suppliedIds.length || expectedIds.some((id, index) => id !== suppliedIds[index])) {
          throw new BadRequestException({ code: 'INCOMPLETE_DISPENSE', message: 'The complete signed prescription must be dispensed as one transaction; partial dispensing is not supported' });
        }

        const movements: Array<{ id: string; batchId: string; prescriptionItemId: string | null; quantity: number }> = [];
        for (const item of prescription.items) {
          if (!item.quantity) throw new ConflictException({ code: 'PRESCRIPTION_QUANTITY_REQUIRED', message: 'A dispensed prescription item must have a quantity' });
          const existingDispense = await tx.inventoryMovement.findMany({
            where: { prescriptionItemId: item.id, movementType: InventoryMovementType.DISPENSE },
            select: { id: true, batchId: true, idempotencyKey: true, availableDelta: true },
          });
          if (existingDispense.length) {
            const retryPrefix = dto.idempotencyKey ? `dispense:${dto.idempotencyKey}:${item.id}:` : null;
            const dispensedQuantity = existingDispense.reduce(
              (sum, movement) => sum.plus(new Prisma.Decimal(movement.availableDelta).abs()),
              new Prisma.Decimal(0),
            );
            const isMatchingRetry = retryPrefix !== null
              && dispensedQuantity.equals(new Prisma.Decimal(item.quantity))
              && existingDispense.every((movement) => movement.idempotencyKey?.startsWith(retryPrefix)
                && movement.idempotencyKey === `${retryPrefix}${movement.batchId}`.slice(0, 100));
            if (!isMatchingRetry) {
              throw new ConflictException({ code: 'PRESCRIPTION_ALREADY_DISPENSED', message: 'This prescription has already been dispensed' });
            }
            movements.push(...existingDispense.map((movement) => ({
              id: movement.id,
              batchId: movement.batchId,
              prescriptionItemId: item.id,
              quantity: Math.abs(Number(movement.availableDelta)),
            })));
            continue;
          }

          let remaining = Number(item.quantity);
          const batches = await tx.medicineBatch.findMany({
            where: { medicineId: item.medicineId, expiresOn: { gt: new Date() }, quantityOnHand: { gt: 0 } },
            orderBy: [{ expiresOn: 'asc' }, { firstReceivedAt: 'asc' }, { id: 'asc' }],
          });
          const available = batches.reduce((sum, batch) => sum + Number(batch.quantityOnHand), 0);
          if (available < remaining) throw new ConflictException({ code: 'INSUFFICIENT_STOCK', message: `Insufficient unexpired stock for ${item.medicine.name}` });

          for (const batch of batches) {
            if (remaining <= 0) break;
            const quantity = Math.min(remaining, Number(batch.quantityOnHand));
            const keySeed = dto.idempotencyKey ?? randomUUID();
            const movementKey = `dispense:${keySeed}:${item.id}:${batch.id}`.slice(0, 100);
            const previous = await tx.inventoryMovement.findFirst({ where: { idempotencyKey: movementKey } });
            if (previous) {
              if (previous.movementType !== InventoryMovementType.DISPENSE
                || previous.prescriptionItemId !== item.id
                || previous.batchId !== batch.id
                || !new Prisma.Decimal(previous.availableDelta).abs().equals(quantity)) {
                throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSE', message: 'The idempotency key was already used for a different stock operation' });
              }
              movements.push({ id: previous.id, batchId: previous.batchId, prescriptionItemId: previous.prescriptionItemId, quantity: Math.abs(Number(previous.availableDelta)) });
            } else {
              const movement = await tx.inventoryMovement.create({ data: {
                hospitalId: actor.hospitalId,
                batchId: batch.id,
                actorUserId: actor.userId,
                prescriptionItemId: item.id,
                movementType: InventoryMovementType.DISPENSE,
                availableDelta: -quantity,
                quarantinedDelta: 0,
                reason: 'Prescription dispensing',
                idempotencyKey: movementKey,
                occurredAt: new Date(),
              } });
              await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'InventoryMovement', targetId: movement.id, ipAddress: ip, requestId, occurredAt: new Date() } });
              movements.push({ id: movement.id, batchId: movement.batchId, prescriptionItemId: movement.prescriptionItemId, quantity });
            }
            remaining -= quantity;
          }
          if (remaining !== 0) throw new ConflictException({ code: 'INSUFFICIENT_STOCK', message: `Insufficient unexpired stock for ${item.medicine.name}` });
        }

        const invoiceUpsert = await tx.invoice.upsert({
          where: { hospitalId_appointmentId: { hospitalId: actor.hospitalId, appointmentId: prescription.appointmentId } },
          update: {},
          create: {
            hospitalId: actor.hospitalId,
            appointmentId: prescription.appointmentId,
            patientId: prescription.patientId,
            invoiceNumber: `INV-${new Date().getUTCFullYear()}-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
            status: 'DRAFT',
            currencyCode: 'INR',
            subtotal: 0,
            discountAmount: 0,
            taxAmount: 0,
            totalAmount: 0,
          },
        });
        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceUpsert.id}::uuid AND "hospitalId" = ${actor.hospitalId}::uuid FOR UPDATE`;
        const invoice = await tx.invoice.findFirst({ where: { id: invoiceUpsert.id, hospitalId: actor.hospitalId } });
        if (!invoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'The appointment invoice was not found' });
        if (invoice.status !== 'DRAFT') {
          throw new ConflictException({ code: 'INVOICE_NOT_DRAFT', message: 'Dispensing cannot add charges to a finalized or paid invoice' });
        }
        for (const movement of movements) {
          const batch = await tx.medicineBatch.findFirst({
            where: { id: movement.batchId },
            include: { medicine: { select: { name: true } } },
          });
          if (!batch) throw new NotFoundException({ code: 'BATCH_NOT_FOUND', message: 'Dispensed batch was not found' });
          const unitPrice = new Prisma.Decimal(batch.mrp);
          const quantity = new Prisma.Decimal(movement.quantity);
          const lineTotal = unitPrice.mul(quantity).toDecimalPlaces(2);
          const sourceKey = `pharmacy:${movement.prescriptionItemId}:${movement.batchId}`;
          const existingLine = await tx.invoiceItem.findFirst({ where: { sourceKey } });
          if (existingLine) continue;
          await tx.invoiceItem.create({
            data: {
              hospitalId: actor.hospitalId,
              invoiceId: invoice.id,
              appointmentId: prescription.appointmentId,
              patientId: prescription.patientId,
              sourceKey,
              category: 'PHARMACY',
              description: `${batch.medicine.name} batch ${batch.batchNumber}`,
              quantity,
              unitPrice,
              lineTotal,
              prescriptionItemId: movement.prescriptionItemId,
            },
          });
        }
        const invoiceItems = await tx.invoiceItem.findMany({ where: { invoiceId: invoice.id }, select: { lineTotal: true } });
        const total = invoiceItems.reduce((sum, item) => sum.plus(item.lineTotal), new Prisma.Decimal(0)).toDecimalPlaces(2);
        await tx.invoice.update({ where: { id: invoice.id }, data: { subtotal: total, totalAmount: total } });
        return { prescriptionId, dispensed: true, movements: movements.map((movement) => ({ id: movement.id, batchId: movement.batchId, prescriptionItemId: movement.prescriptionItemId })) };
        }),
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        const meta = error.meta as { code?: string; message?: string } | undefined;
        const message = String(meta?.message ?? error.message);
        if (meta?.code === '23514' || /dispense quantity exceeds|negative balance|expired/i.test(message)) {
          throw new ConflictException({ code: 'PRESCRIPTION_ALREADY_DISPENSED', message: 'The prescription was already dispensed or stock changed concurrently' });
        }
      }
      throw error;
    }
  }

  async listLowStock(actor: AuthenticatedActor) {
    if (actor.role !== UserRole.PHARMACIST && actor.role !== UserRole.HOSPITAL_ADMIN) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Pharmacists and Hospital Admins may view pharmacy low-stock alerts' });
    }
    const now = new Date();
    const medicines = await this.prisma.medicine.findMany({
      where: { isActive: true },
      include: { batches: { where: { expiresOn: { gt: now } }, select: { quantityOnHand: true, quantityQuarantined: true } } },
      orderBy: { name: 'asc' },
    });
    return medicines
      .map((medicine) => ({
        id: medicine.id,
        name: medicine.name,
        reorderLevel: medicine.reorderLevel,
        available: medicine.batches.reduce((sum, batch) => sum + Math.max(0, Number(batch.quantityOnHand) - Number(batch.quantityQuarantined)), 0),
      }))
      .filter((medicine) => medicine.available <= Number(medicine.reorderLevel));
  }

  async listExpiryAlerts(actor: AuthenticatedActor, days: number) {
    this.assertPharmacist(actor);
    const now = new Date();
    const limit = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
    return this.prisma.medicineBatch.findMany({
      where: { expiresOn: { gt: now, lte: limit }, quantityOnHand: { gt: 0 } },
      orderBy: [{ expiresOn: 'asc' }, { firstReceivedAt: 'asc' }, { id: 'asc' }],
      include: { medicine: { select: { id: true, name: true, stockUnit: true } } },
    });
  }

  async listMovements(actor: AuthenticatedActor, query: PharmacySearchQueryDto) {
    this.assertPharmacist(actor);
    const where: Prisma.InventoryMovementWhereInput = {};
    if (query.medicineId) where.batch = { medicineId: query.medicineId };
    const [total, items] = await Promise.all([
      this.prisma.inventoryMovement.count({ where }),
      this.prisma.inventoryMovement.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { batch: { include: { medicine: true } }, actor: { select: { id: true, firstName: true, lastName: true } } },
      }),
    ]);
    return { items, page: query.page, pageSize: query.pageSize, total };
  }

  async listBatches(actor: AuthenticatedActor, query: PharmacySearchQueryDto) {
    this.assertPharmacist(actor);
    const where: Prisma.MedicineBatchWhereInput = {};
    if (query.medicineId) where.medicineId = query.medicineId;
    const [total, items] = await Promise.all([
      this.prisma.medicineBatch.count({ where }),
      this.prisma.medicineBatch.findMany({
        where,
        orderBy: [{ expiresOn: 'asc' }, { firstReceivedAt: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { medicine: { select: { id: true, name: true, stockUnit: true } }, movements: { orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 20 } },
      }),
    ]);
    return { items, page: query.page, pageSize: query.pageSize, total };
  }
}
