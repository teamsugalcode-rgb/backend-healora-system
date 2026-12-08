import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/decorators';
import { getRequestContext } from '../common/request-context';
import { PageQuery, pageResult, paginate } from '../common/pagination';

export interface AuditEntry {
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  patientId?: string | null;
  details?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(private prisma: PrismaService) {}

  /** Records who viewed, created, edited, or released a record (FR-10.5). Never throws. */
  async log(entry: AuditEntry) {
    const ctx = getRequestContext();
    try {
      await this.prisma.auditLog.create({
        data: {
          userId: entry.userId ?? null,
          action: entry.action,
          entity: entry.entity,
          entityId: entry.entityId ?? null,
          patientId: entry.patientId ?? null,
          details: (entry.details as Prisma.InputJsonValue) ?? undefined,
          ipAddress: ctx.ip,
          userAgent: ctx.userAgent?.slice(0, 300),
        },
      });
    } catch (err) {
      this.logger.error(`Failed to write audit log: ${(err as Error).message}`);
    }
  }

  /**
   * A patient may only reach their own records. Any other attempt is denied and logged
   * (acceptance criteria, section 11).
   */
  async assertPatientAccess(user: AuthUser, patientId: string, entity = 'Patient', entityId?: string) {
    if (user.role !== Role.PATIENT) return;
    if (user.patientId && user.patientId === patientId) return;
    await this.log({
      userId: user.userId,
      action: 'ACCESS_DENIED',
      entity,
      entityId: entityId ?? patientId,
      patientId,
    });
    throw new ForbiddenException('You do not have access to this record');
  }

  async list(query: PageQuery & { userId?: string; patientId?: string; entity?: string; action?: string; from?: string; to?: string }) {
    const { skip, take, page, pageSize } = paginate(query);
    const where: Prisma.AuditLogWhereInput = {
      userId: query.userId || undefined,
      patientId: query.patientId || undefined,
      entity: query.entity || undefined,
      action: query.action || undefined,
      createdAt:
        query.from || query.to
          ? { gte: query.from ? new Date(query.from) : undefined, lte: query.to ? new Date(query.to) : undefined }
          : undefined,
    };
    if (query.search) {
      where.OR = [
        { entity: { contains: query.search, mode: 'insensitive' } },
        { action: { contains: query.search, mode: 'insensitive' } },
        { entityId: { contains: query.search } },
        { user: { email: { contains: query.search, mode: 'insensitive' } } },
      ];
    }
    const [items, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: { user: { select: { id: true, email: true, firstName: true, lastName: true, role: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return pageResult(items, total, page, pageSize);
  }
}
