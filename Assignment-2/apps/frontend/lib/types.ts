export type UserRole =
  | 'SUPER_ADMIN'
  | 'HOSPITAL_ADMIN'
  | 'DOCTOR'
  | 'NURSE'
  | 'RECEPTIONIST'
  | 'LAB_TECHNICIAN'
  | 'PHARMACIST'
  | 'ACCOUNTANT'
  | 'PATIENT';

export interface AuthUser {
  id: string;
  hospitalId: string;
  role: UserRole;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
  phoneVerified?: boolean;
  canApproveLabReports: boolean;
  permissions: string[];
}

export interface PatientMe {
  id: string;
  dateOfBirth: string | null;
  sexForReferenceRange: 'MALE' | 'FEMALE' | 'UNKNOWN' | 'NOT_SPECIFIED' | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages?: number;
}

export interface CustomerHospital {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  isActive: boolean;
  createdAt: string;
}

export interface HospitalOnboardingResult {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  isActive: boolean;
  initialAdmin: { id: string; email: string; role: UserRole };
  invitationToken: string;
  invitationExpiresIn: number;
}

export interface DepartmentItem {
  id: string;
  name: string;
  code: string | null;
  description?: string | null;
  consultationFee: string | number;
  isActive: boolean;
}

export interface DoctorDirectoryItem {
  id: string;
  specialization: string;
  licenseNumber: string | null;
  isActive: boolean;
  user: {
    id: string;
    firstName: string;
    lastName: string;
    phone?: string | null;
  };
  doctorDepartments: Array<{
    department: {
      id: string;
      name: string;
      isActive: boolean;
    };
  }>;
}

export interface StaffDirectoryItem {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  role: UserRole;
  isActive: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
}

export interface RoomItem {
  id: string;
  departmentId?: string | null;
  department?: { name: string } | null;
  _count?: { beds: number };
  code: string;
  name: string | null;
  floorLabel: string | null;
  isActive: boolean;
}

export interface BedAssignmentSummary {
  id: string;
  patientId: string;
  startedAt: string;
  patient: {
    id: string;
    user: {
      firstName: string;
      lastName: string;
    };
  };
}

export interface BedItem {
  id: string;
  label: string;
  isActive: boolean;
  room: {
    id: string;
    code: string;
    name: string | null;
  };
  bedAssignments: BedAssignmentSummary[];
}

export interface HospitalAnalytics {
  timezone: string;
  snapshotAsOf: string;
  currentSnapshot: {
    patients: number;
    activeDoctors: number;
    activeStaff: number;
    departments: number;
    activeBedAssignments: number;
  };
  period: {
    from: string | null;
    to: string | null;
    startInclusive: string | null;
    endExclusive: string;
    patientsRegistered: number;
    doctorsCreatedAndActive: number;
    staffCreatedAndActive: number;
    departmentsCreatedAndActive: number;
    appointmentsByCurrentStatus: Array<{ id: string; status: AppointmentStatus; count: number }>;
    bedAssignmentsStarted: number;
    invoiceValueByStatus: Record<string, Record<string, string>>;
    outstandingBalanceByCurrency: Record<string, string>;
    grossSuccessfulCollectionsByCurrency: Record<string, string>;
    netCollections: { available: boolean; reason: string };
  };
}

export type AppointmentStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';

export interface AppointmentItem {
  id: string;
  hospitalId: string;
  doctorId: string;
  patientId: string;
  departmentId: string;
  startAt: string;
  endAt: string;
  scheduledTimezone: string;
  status: AppointmentStatus;
  isEmergency: boolean;
  cancellationReason: string | null;
  createdAt: string;
  doctor: {
    id: string;
    specialization: string;
    user: { firstName: string; lastName: string };
  };
  patient: {
    id: string;
    user: { firstName: string; lastName: string };
  };
  department: {
    id: string;
    name: string;
  };
  medicalRecord?: {
    id: string;
  } | null;
}

export interface AvailableSlot {
  startAt: string;
  endAt: string;
  timezone: string;
  startOffsetMinutes: number;
  endOffsetMinutes: number;
}

export interface DoctorAvailabilityException {
  id: string;
  exceptionDate: string;
  kind: 'CLOSED' | 'OVERRIDE_OPEN';
  startLocalTime: string | null;
  endLocalTime: string | null;
  reason: string | null;
}

export interface DoctorAvailabilityItem {
  id: string;
  departmentId: string;
  weekday: number;
  startLocalTime: string;
  endLocalTime: string;
  slotMinutes: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
  exceptions: DoctorAvailabilityException[];
}

export type MedicalEntryType =
  | 'VITALS'
  | 'CHIEF_COMPLAINT'
  | 'SYMPTOMS'
  | 'DIFFERENTIAL_DIAGNOSIS'
  | 'CONFIRMED_DIAGNOSIS'
  | 'TREATMENT_PLAN'
  | 'ALLERGY'
  | 'MEDICATION_HISTORY'
  | 'VACCINATION'
  | 'FAMILY_HISTORY'
  | 'GENERAL_NOTE';

export interface MedicalRecordAmendment {
  id: string;
  createdByUserId: string;
  targetFieldPath: string;
  sequence: number;
  previousValue: unknown;
  correctedValue: unknown;
  reason: string;
  createdAt: string;
}

export interface MedicalRecordEntryItem {
  id: string;
  entryType: MedicalEntryType;
  authoredByUserId: string;
  capturedAt: string;
  payload: Record<string, unknown>;
  currentPayload: Record<string, unknown>;
  amendments: MedicalRecordAmendment[];
}

export interface MedicalRecordAttachmentItem {
  id: string;
  originalFileName: string;
  mimeType: string;
  byteSize: number;
  sha256Hex: string;
  createdAt: string;
}

export interface MedicalRecordItem {
  id: string;
  hospitalId: string;
  appointmentId: string;
  patientId: string;
  doctorId: string;
  appointmentStartAt: string;
  appointmentStatus: AppointmentStatus;
  createdByDoctorId: string;
  createdAt: string;
  entries: MedicalRecordEntryItem[];
  attachments: MedicalRecordAttachmentItem[];
}

export type MedicineForm = 'TABLET' | 'CAPSULE' | 'SYRUP' | 'INJECTION' | 'TOPICAL';

export interface MedicineBatchItem {
  id: string;
  medicineId: string;
  batchNumber: string;
  manufacturedOn: string;
  expiresOn: string;
  firstReceivedAt: string;
  quantityOnHand: string | number;
  quantityQuarantined: string | number;
  unitCost: string | number;
  mrp: string | number;
  medicine?: {
    id: string;
    name: string;
    stockUnit: string;
  };
  movements?: InventoryMovementItem[];
}

export interface MedicineItem {
  id: string;
  name: string;
  searchName: string;
  form: MedicineForm;
  strength: string | null;
  stockUnit: string;
  reorderLevel: string | number;
  isActive: boolean;
  batches?: MedicineBatchItem[];
}

export interface InventoryMovementItem {
  id: string;
  batchId: string;
  movementType: 'RECEIPT' | 'DISPENSE' | 'QUARANTINE' | 'RELEASE_FROM_QUARANTINE' | 'ADJUSTMENT' | 'WRITE_OFF';
  availableDelta: string | number;
  quarantinedDelta: string | number;
  reason: string | null;
  occurredAt: string;
  batch?: {
    batchNumber: string;
    medicine?: {
      id: string;
      name: string;
      stockUnit: string;
    };
  };
  actor?: {
    id: string;
    firstName: string;
    lastName: string;
  } | null;
}

export interface PrescriptionItemLine {
  id: string;
  medicineId: string;
  lineNumber: number;
  dosage: string;
  frequency: 'OD' | 'BD' | 'TDS' | 'QID' | 'SOS';
  durationDays: number;
  specialInstructions: string | null;
  quantity: string | number | null;
  quantityUnit: string | null;
  routeOfAdministration: string | null;
  refillsRemaining: number;
  medicine: {
    id: string;
    name: string;
    form: MedicineForm;
    strength: string | null;
  };
}

export interface PrescriptionRecord {
  id: string;
  medicalRecordId: string;
  appointmentId: string;
  patientId: string;
  doctorId: string;
  status: 'DRAFT' | 'SIGNED';
  signedAt: string | null;
  createdAt: string;
  isDispensed?: boolean;
  items: PrescriptionItemLine[];
  doctor?: { user: { firstName: string; lastName: string } };
  patient?: { user: { firstName: string; lastName: string } };
}

export type LabOrderStatus =
  | 'ORDERED'
  | 'SAMPLE_COLLECTED'
  | 'PROCESSING'
  | 'RESULTS_UPLOADED'
  | 'APPROVED'
  | 'CANCELLED';

export interface LabTestCatalogueItem {
  id: string;
  code: string;
  name: string;
  testType: string;
  price: string | number;
  isActive: boolean;
  referenceRanges?: Array<{
    lowerBound: string | number | null;
    upperBound: string | number | null;
    unit: string;
    sexCategory: 'ANY' | 'MALE' | 'FEMALE';
  }>;
}

export interface LabObservationItem {
  id: string;
  analyteCode: string;
  analyteName: string;
  valueNumeric: string | number | null;
  valueText: string | null;
  unit: string | null;
  referenceLowerSnapshot: string | number | null;
  referenceUpperSnapshot: string | number | null;
  referenceUnitSnapshot: string | null;
  flag: 'NORMAL' | 'LOW' | 'HIGH' | 'ABNORMAL' | 'UNCLASSIFIED';
}

export interface LabResultItem {
  id: string;
  orderTestId: string;
  revision: number;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  uploadedByUserId: string;
  reviewedByUserId: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  observations: LabObservationItem[];
  attachments?: LabReportAttachmentItem[];
  isCurrent?: boolean;
}

export interface LabReportAttachmentItem {
  id: string;
  labResultId: string;
  originalFileName: string;
  mimeType: string;
  byteSize: string | number;
  createdAt: string;
}

export interface LabOrderTestItem {
  id: string;
  labTestId: string;
  lineNumber: number;
  status: 'PENDING' | 'PROCESSING' | 'CANCELLED';
  labTest: LabTestCatalogueItem;
  results: LabResultItem[];
}

export interface LabOrderItem {
  id: string;
  medicalRecordId: string;
  appointmentId: string;
  patientId: string;
  orderedByUserId: string;
  sampleIdentifier: string | null;
  sampleCollectedAt: string | null;
  status: LabOrderStatus;
  createdAt: string;
  tests: LabOrderTestItem[];
}

export type InvoiceStatus = 'DRAFT' | 'FINALIZED' | 'PAID';
export type InvoiceItemCategory = 'CONSULTATION' | 'LAB' | 'PHARMACY' | 'ROOM' | 'PROCEDURE' | 'OTHER';

export interface InvoiceLineItem {
  id: string;
  category: InvoiceItemCategory;
  description: string;
  quantity: string | number;
  unitPrice: string | number;
  lineTotal: string | number;
}

export interface PaymentAttemptItem {
  id: string;
  invoiceId: string;
  method: 'RAZORPAY' | 'CASH' | 'STRIPE';
  status: 'INITIATED' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  amount: string | number;
  currencyCode: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  receiptNote?: string | null;
  initiatedAt?: string;
  verifiedAt?: string | null;
  createdAt?: string;
  invoice?: {
    id: string;
    invoiceNumber: string;
    status: InvoiceStatus;
    patientId: string;
  };
}

export interface InvoiceItem {
  id: string;
  appointmentId: string;
  patientId: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  currencyCode: string;
  subtotal: string | number;
  discountAmount: string | number;
  taxAmount: string | number;
  totalAmount: string | number;
  finalizedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  items: InvoiceLineItem[];
  paymentAttempts: PaymentAttemptItem[];
}

export interface NotificationItem {
  id: string;
  eventType: string;
  readAt: string | null;
  createdAt: string;
  related: {
    appointmentId: string | null;
    labResultId: string | null;
    prescriptionId: string | null;
    invoiceId: string | null;
    paymentAttemptId: string | null;
    medicineBatchId: string | null;
  };
  deliveries: Array<{
    channel: 'IN_APP' | 'EMAIL' | 'SMS';
    status: 'QUEUED' | 'PROCESSING' | 'SENT' | 'FAILED';
    sentAt: string | null;
  }>;
}

export interface NotificationPreferenceItem {
  hospitalId: string;
  userId: string;
  channel: 'IN_APP' | 'EMAIL' | 'SMS';
  enabled: boolean;
  consentUpdatedAt: string | null;
  updatedAt: string;
}
