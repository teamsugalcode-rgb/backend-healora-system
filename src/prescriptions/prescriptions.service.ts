import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { HealthItemType, Prisma, PrescriptionStatus, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { AuthUser } from '../common/decorators';
import { prescriptionRef } from '../common/codes';
import { pageResult, paginate } from '../common/pagination';
import { CreatePrescriptionDto, PrescriptionItemDto, PrescriptionQuery, UpdatePrescriptionStatusDto } from './prescriptions.dto';

const detailInclude = {
  items: true,
  patient: {
    select: { id: true, patientCode: true, firstName: true, middleName: true, lastName: true, birthDate: true, sex: true, address: true },
  },
  doctor: {
    select: {
      id: true,
      specialty: true,
      licenseNumber: true,
      ptrNumber: true,
      s2Number: true,
      signatureData: true,
      user: { select: { firstName: true, lastName: true } },
    },
  },
} satisfies Prisma.PrescriptionInclude;

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

@Injectable()
export class PrescriptionsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private notifications: NotificationsService,
    private settings: SettingsService,
  ) {}

  /** Only doctors create prescriptions (business rule 3). */
  async create(dto: CreatePrescriptionDto, actor: AuthUser) {
    const visit = await this.prisma.visit.findUnique({ where: { id: dto.visitId } });
    if (!visit) throw new NotFoundException('Visit not found');
    if (visit.doctorId !== actor.doctorId) throw new ForbiddenException('Only the attending doctor can prescribe for this visit');

    const conflicts = await this.allergyConflicts(visit.patientId, dto.items);
    if (conflicts.length && !dto.acknowledgeAllergyWarning) {
      throw new ConflictException({
        message: 'This prescription may conflict with the patient’s documented allergies.',
        code: 'ALLERGY_WARNING',
        conflicts,
      });
    }

    const prescription = await this.prisma.prescription.create({
      data: {
        referenceCode: prescriptionRef(),
        visitId: visit.id,
        patientId: visit.patientId,
        doctorId: visit.doctorId,
        notes: dto.notes?.trim() || null,
        isControlled: dto.isControlled ?? false,
        items: {
          create: dto.items.map((i) => ({
            ...i,
            brandName: i.brandName?.trim() || null,
            instructions: i.instructions?.trim() || null,
          })),
        },
      },
      include: detailInclude,
    });
    await this.audit.log({
      userId: actor.userId,
      action: 'CREATE',
      entity: 'Prescription',
      entityId: prescription.id,
      patientId: visit.patientId,
      details: { items: dto.items.length, allergyWarningAcknowledged: conflicts.length > 0 },
    });
    await this.notifications.notifyPatient(visit.patientId, {
      type: 'PRESCRIPTION_ISSUED',
      title: 'New prescription',
      message: 'Your doctor issued a new prescription. Log in to Healora to view it.',
      link: `/portal/prescriptions/${prescription.id}`,
    });
    return prescription;
  }

  /** Matches each drug against the patient's documented allergies (FR-6.2). */
  async allergyConflicts(patientId: string, items: Pick<PrescriptionItemDto, 'genericName' | 'brandName'>[]) {
    const allergies = await this.prisma.healthItem.findMany({
      where: { patientId, type: HealthItemType.ALLERGY, isActive: true },
    });
    const conflicts: { drug: string; allergy: string }[] = [];
    for (const item of items) {
      const names = [item.genericName, item.brandName].filter(Boolean).map((n) => normalize(n!));
      for (const allergy of allergies) {
        const a = normalize(allergy.name);
        if (a.length < 3) continue;
        if (names.some((n) => n.includes(a) || a.includes(n))) {
          conflicts.push({ drug: item.brandName ? `${item.genericName} (${item.brandName})` : item.genericName, allergy: allergy.name });
        }
      }
    }
    return conflicts;
  }

  async list(query: PrescriptionQuery, actor: AuthUser) {
    const { skip, take, page, pageSize } = paginate(query);
    const where: Prisma.PrescriptionWhereInput = { patientId: query.patientId, status: query.status };
    if (actor.role === Role.PATIENT) where.patientId = actor.patientId ?? '__none__';
    if (query.search) {
      where.OR = [
        { referenceCode: { contains: query.search, mode: 'insensitive' } },
        { items: { some: { genericName: { contains: query.search, mode: 'insensitive' } } } },
        { items: { some: { brandName: { contains: query.search, mode: 'insensitive' } } } },
      ];
    }
    const [items, total] = await this.prisma.$transaction([
      this.prisma.prescription.findMany({
        where,
        skip,
        take,
        orderBy: { issuedAt: 'desc' }, // newest first (UC-2)
        include: {
          items: true,
          doctor: { select: { specialty: true, user: { select: { firstName: true, lastName: true } } } },
          patient: { select: { id: true, patientCode: true, firstName: true, lastName: true } },
        },
      }),
      this.prisma.prescription.count({ where }),
    ]);
    return pageResult(items, total, page, pageSize);
  }

  async get(id: string, actor: AuthUser) {
    const prescription = await this.prisma.prescription.findUnique({ where: { id }, include: detailInclude });
    if (!prescription) throw new NotFoundException('Prescription not found');
    await this.audit.assertPatientAccess(actor, prescription.patientId, 'Prescription', id);
    await this.audit.log({ userId: actor.userId, action: 'VIEW', entity: 'Prescription', entityId: id, patientId: prescription.patientId });

    const [clinic, rules] = await Promise.all([this.settings.get('clinic'), this.settings.get('prescriptions')]);
    const downloadAllowed =
      actor.role !== Role.PATIENT ||
      ((!prescription.isControlled || !rules.restrictControlledDownload) && prescription.status !== PrescriptionStatus.CANCELLED);
    return { ...prescription, clinic, downloadAllowed };
  }

  /** Called before a PDF is generated, so every download is checked and audited (FR-6.5, FR-6.10). */
  async recordDownload(id: string, actor: AuthUser) {
    const prescription = await this.get(id, actor);
    if (!prescription.downloadAllowed) {
      await this.audit.log({ userId: actor.userId, action: 'ACCESS_DENIED', entity: 'PrescriptionDownload', entityId: id, patientId: prescription.patientId });
      throw new ForbiddenException('This prescription can only be released at the clinic');
    }
    await this.audit.log({ userId: actor.userId, action: 'DOWNLOAD', entity: 'Prescription', entityId: id, patientId: prescription.patientId });
    return prescription;
  }

  async updateStatus(id: string, dto: UpdatePrescriptionStatusDto, actor: AuthUser) {
    const prescription = await this.prisma.prescription.findUnique({ where: { id } });
    if (!prescription) throw new NotFoundException('Prescription not found');
    const updated = await this.prisma.prescription.update({
      where: { id },
      data: { status: dto.status, statusReason: dto.reason?.trim() || null },
      include: detailInclude,
    });
    await this.audit.log({
      userId: actor.userId,
      action: 'UPDATE_STATUS',
      entity: 'Prescription',
      entityId: id,
      patientId: prescription.patientId,
      details: { from: prescription.status, to: dto.status },
    });
    return updated;
  }

  /** Public authenticity check behind the QR code (FR-6.5). Reveals no medical details. */
  async verify(code: string) {
    const prescription = await this.prisma.prescription.findUnique({
      where: { referenceCode: code.trim().toUpperCase() },
      include: {
        patient: { select: { firstName: true, lastName: true } },
        doctor: { select: { licenseNumber: true, specialty: true, user: { select: { firstName: true, lastName: true } } } },
        _count: { select: { items: true } },
      },
    });
    await this.audit.log({ action: 'VERIFY_LOOKUP', entity: 'Prescription', entityId: prescription?.id, details: { code, found: !!prescription } });
    if (!prescription) return { valid: false };
    const clinic = await this.settings.get('clinic');
    return {
      valid: true,
      referenceCode: prescription.referenceCode,
      status: prescription.status,
      issuedAt: prescription.issuedAt,
      patientInitials: `${prescription.patient.firstName[0]}. ${prescription.patient.lastName[0]}.`,
      doctorName: `Dr. ${prescription.doctor.user.firstName} ${prescription.doctor.user.lastName}`,
      specialty: prescription.doctor.specialty,
      licenseNumber: prescription.doctor.licenseNumber,
      itemCount: prescription._count.items,
      clinicName: clinic.name,
    };
  }
}
