import { ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { TenantContextService } from '../../common/tenant-context.service';

const TENANT_MODELS = new Set([
  'User', 'Department', 'Doctor', 'Patient', 'Address', 'Room', 'Bed', 'BedAssignment', 'DoctorDepartment',
  'DoctorAvailability', 'DoctorAvailabilityException', 'Appointment', 'AppointmentReschedule', 'MedicalRecord',
  'MedicalRecordEntry', 'MedicalRecordAmendment', 'MedicalRecordAttachment', 'Prescription', 'PrescriptionItem',
  'Medicine', 'MedicineBatch', 'InventoryMovement', 'LabTest', 'LabReferenceRange', 'LabOrder', 'LabOrderTest',
  'LabResult', 'LabResultObservation', 'LabReportAttachment', 'Invoice', 'InvoiceItem', 'PaymentAttempt',
  'PaymentWebhookReceipt', 'Notification', 'NotificationPreference', 'NotificationDelivery', 'AuditLog',
  'AppointmentReminderOutbox',
  'NursePatientAssignment',
  'MedicationAdministration',
  'MedicationAdministrationCorrection',
]);

const WRITE_WHERE_OPERATIONS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy', 'update', 'updateMany', 'updateManyAndReturn', 'delete', 'deleteMany', 'upsert']);
const CREATE_OPERATIONS = new Set(['create', 'createMany', 'createManyAndReturn']);
const WRITE_OPERATIONS = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn', 'delete', 'deleteMany', 'upsert']);
type DelegateOperations = Record<string, (input: unknown) => Promise<unknown>>;
const MODEL_BY_DELEGATE = new Map([...TENANT_MODELS, 'Hospital'].map((model) => [model[0].toLowerCase() + model.slice(1), model]));

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function scopeArgs(model: string | undefined, operation: string, args: unknown, context: NonNullable<ReturnType<TenantContextService['current']>> | undefined): unknown {
  if (!model) return args;
  const input = asRecord(args) ?? {};
  if (model === 'Hospital') {
    if (CREATE_OPERATIONS.has(operation)) {
      if (context?.systemJob || (context?.platformOperation && context.role === 'SUPER_ADMIN')) return args;
      throw new ForbiddenException('Hospital creation requires the platform onboarding workflow');
    }
    const hospitalId = context?.hospitalId;
    if (!hospitalId) return args;
    const scoped: Record<string, unknown> = { ...input };
    if (WRITE_WHERE_OPERATIONS.has(operation)) scoped.where = { ...(asRecord(input.where) ?? {}), id: hospitalId };
    if (operation === 'update') scoped.data = { ...(asRecord(input.data) ?? {}), id: hospitalId };
    if (operation === 'updateMany' || operation === 'updateManyAndReturn') scoped.data = { ...(asRecord(input.data) ?? {}), id: hospitalId };
    if (operation === 'upsert') throw new ForbiddenException('Authenticated requests cannot upsert hospitals through generic data access');
    return scoped;
  }
  if (!TENANT_MODELS.has(model)) return args;
  const hospitalId = context?.hospitalId;
  if (!hospitalId) {
    if (context?.platformOperation && context?.role === 'SUPER_ADMIN') return args;
    const where = asRecord(input.where);
    if (WRITE_WHERE_OPERATIONS.has(operation) && typeof where?.hospitalId !== 'string' && !(where?.hospitalId && typeof where.hospitalId === 'object')) {
      throw new ForbiddenException('Tenant-scoped Prisma query requires an explicit hospitalId');
    }
    if (CREATE_OPERATIONS.has(operation)) {
      const records = operation.startsWith('createMany') && Array.isArray(input.data) ? input.data : [input.data];
      if (records.some((record) => typeof asRecord(record)?.hospitalId !== 'string')) throw new ForbiddenException('Tenant-scoped Prisma write requires an explicit hospitalId');
    }
    if (operation === 'upsert' && typeof asRecord(input.create)?.hospitalId !== 'string') throw new ForbiddenException('Tenant-scoped Prisma write requires an explicit hospitalId');
    return args;
  }

  const scoped: Record<string, unknown> = { ...input };
  if (WRITE_WHERE_OPERATIONS.has(operation)) scoped.where = { ...(asRecord(input.where) ?? {}), hospitalId };
  if (CREATE_OPERATIONS.has(operation)) {
    if (operation.startsWith('createMany') && Array.isArray(input.data)) {
      scoped.data = input.data.map((record) => ({ ...(asRecord(record) ?? {}), hospitalId }));
    } else scoped.data = { ...(asRecord(input.data) ?? {}), hospitalId };
  }
  if (operation === 'upsert') scoped.create = { ...(asRecord(input.create) ?? {}), hospitalId };
  if (operation === 'update' || operation === 'updateMany' || operation === 'updateManyAndReturn') scoped.data = { ...(asRecord(input.data) ?? {}), hospitalId };
  return scoped;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly baseTransaction: (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) => Promise<unknown>;

  constructor(config: ConfigService, private readonly tenantContext: TenantContextService) {
    super({ adapter: new PrismaPg({ connectionString: config.getOrThrow<string>('DATABASE_URL') }) });
    this.baseTransaction = super.$transaction.bind(this) as typeof this.baseTransaction;
    const baseTransaction = this.baseTransaction;
    const scopedClient = this.$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            const context = tenantContext.current();
            const scopedArgs = scopeArgs(model, operation, args, context) as typeof args;
            if (!model || !WRITE_OPERATIONS.has(operation)) return query(scopedArgs);
            if (!context?.systemJob && (!context?.userId || !context?.clientIp)) {
              throw new ForbiddenException('Database writes require an authenticated audit context');
            }
            if (context.inTransaction) return query(scopedArgs);
            return baseTransaction(async (tx) => {
              await tx.$queryRaw`SELECT
                set_config('app.actor_user_id', ${context?.userId ?? ''}, true),
                set_config('app.client_ip', ${context?.clientIp ?? ''}, true),
                set_config('app.request_id', ${context?.requestId ?? ''}, true),
                set_config('app.system_job', ${context?.systemJob ? 'on' : 'off'}, true)`;
              const delegateName = model[0].toLowerCase() + model.slice(1);
              const delegate = (tx as unknown as Record<string, DelegateOperations>)[delegateName];
              const method = delegate?.[operation];
              if (!method) throw new Error(`Unsupported Prisma write operation: ${operation}`);
              return method.call(delegate, scopedArgs);
            });
          },
        },
      },
    });
    return new Proxy(this, {
      get(target, property, receiver) {
        if (property === '$transaction') return (callback: unknown, ...options: unknown[]) => {
          if (typeof callback !== 'function' || options.length) throw new ForbiddenException('Use an interactive Prisma transaction with the MedCore audit context');
          return (target as PrismaService).runTransaction(callback as (tx: Prisma.TransactionClient) => Promise<unknown>);
        };
        if (typeof property === 'string' && property.startsWith('$')) {
          if (tenantContext.current() && ['$queryRaw', '$queryRawUnsafe', '$executeRaw', '$executeRawUnsafe'].includes(property)) {
            throw new ForbiddenException('Raw SQL is unavailable inside tenant-scoped requests');
          }
          const method = Reflect.get(scopedClient, property, scopedClient) as unknown;
          return typeof method === 'function' ? method.bind(scopedClient) : method;
        }
        if (typeof property === 'string' && [...TENANT_MODELS].some((model) => model[0].toLowerCase() + model.slice(1) === property)) {
          return Reflect.get(scopedClient, property, scopedClient);
        }
        return Reflect.get(target, property, receiver);
      },
    }) as PrismaService;
  }

  async withWriteContext<T>(context: { userId?: string; actorHospitalId?: string; hospitalId?: string; role?: AuthenticatedActor['role']; clientIp?: string; requestId?: string; systemJob?: boolean; platformOperation?: boolean }, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    if (!context.systemJob && (!context.userId || !context.clientIp)) throw new ForbiddenException('A user and client IP are required for database writes');
    const caller = this.tenantContext.current();
    if (caller?.userId && caller.userId !== context.userId) throw new ForbiddenException('Write actor cannot differ from the authenticated request actor');
    if (caller?.hospitalId && caller.role !== 'SUPER_ADMIN' && caller.hospitalId !== context.hospitalId) throw new ForbiddenException('Write tenant cannot differ from the authenticated hospital');
    if (context.platformOperation && caller?.role !== 'SUPER_ADMIN' && !context.systemJob) throw new ForbiddenException('Platform onboarding requires Super Admin');
    return this.tenantContext.runWithWriteContext({ ...context, inTransaction: false }, () => this.runTransaction(callback));
  }

  private runTransaction<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const current = this.tenantContext.current();
    if (current?.inTransaction) throw new ForbiddenException('Nested database transactions are not supported');
    if (current && !current.systemJob && (!current.userId || !current.clientIp)) throw new ForbiddenException('Database transactions require an authenticated audit context');
    return this.baseTransaction(async (rawTx) => {
      let writeContext = current;
      if (current?.systemJob && !current.clientIp) {
        const [{ clientIp }] = await rawTx.$queryRaw<Array<{ clientIp: string | null }>>`
          SELECT inet_client_addr()::text AS "clientIp"
        `;
        writeContext = { ...current, clientIp: clientIp ?? undefined };
      }
      if (writeContext?.systemJob || (writeContext?.userId && writeContext.clientIp)) {
        await rawTx.$queryRaw`SELECT
          set_config('app.actor_user_id', ${writeContext.userId ?? ''}, true),
          set_config('app.client_ip', ${writeContext.clientIp ?? ''}, true),
          set_config('app.request_id', ${writeContext.requestId ?? ''}, true),
          set_config('app.system_job', ${writeContext.systemJob ? 'on' : 'off'}, true)`;
      }
      const transactionContext = { ...(writeContext ?? {}), inTransaction: true as const };
      const scopedTx = this.scopeTransactionClient(rawTx, transactionContext);
      return this.tenantContext.runWithWriteContext(transactionContext, () => callback(scopedTx));
    }) as Promise<T>;
  }

  private scopeTransactionClient(tx: Prisma.TransactionClient, context: NonNullable<ReturnType<TenantContextService['current']>> & { inTransaction: true }): Prisma.TransactionClient {
    return new Proxy(tx, {
      get(target, property, receiver) {
        if (typeof property !== 'string' || !MODEL_BY_DELEGATE.has(property)) {
          const value = Reflect.get(target, property, receiver) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        }
        const model = MODEL_BY_DELEGATE.get(property)!;
        const delegate = Reflect.get(target, property, target) as object;
        return new Proxy(delegate, {
          get(delegateTarget, operation, delegateReceiver) {
            const method = Reflect.get(delegateTarget, operation, delegateReceiver) as unknown;
            if (typeof operation !== 'string' || typeof method !== 'function') return method;
            return (...args: unknown[]) => {
              const scopedArgs = scopeArgs(model, operation, args[0], context);
              if (WRITE_OPERATIONS.has(operation) && !context.systemJob && (!context.userId || !context.clientIp)) {
                throw new ForbiddenException('Database writes require an authenticated audit context');
              }
              return method.call(delegateTarget, scopedArgs, ...args.slice(1));
            };
          },
        });
      },
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Connected to PostgreSQL');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    this.logger.log('Disconnected from PostgreSQL');
  }
}
