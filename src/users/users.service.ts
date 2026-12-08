import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role, UserStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { normalizeMobile } from '../common/phone';
import { pageResult, paginate } from '../common/pagination';
import { AdminResetPasswordDto, CreateUserDto, UpdateUserDto, UserQuery } from './users.dto';

const userSelect = {
  id: true,
  role: true,
  email: true,
  mobile: true,
  firstName: true,
  lastName: true,
  status: true,
  twoFactorEnabled: true,
  failedLoginAttempts: true,
  lastLoginAt: true,
  emailVerifiedAt: true,
  deactivatedAt: true,
  createdAt: true,
  doctor: true,
  patient: { select: { id: true, patientCode: true } },
} satisfies Prisma.UserSelect;

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  async list(query: UserQuery) {
    const { skip, take, page, pageSize } = paginate(query);
    const where: Prisma.UserWhereInput = {
      role: query.role,
      status: query.status,
      ...(query.search
        ? {
            OR: [
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { mobile: { contains: query.search } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({ where, skip, take, select: userSelect, orderBy: [{ role: 'asc' }, { lastName: 'asc' }] }),
      this.prisma.user.count({ where }),
    ]);
    return pageResult(items, total, page, pageSize);
  }

  async get(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: userSelect });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  /** Staff and doctor accounts are created only by an administrator (FR-1.5). */
  async create(dto: CreateUserDto, actorId: string) {
    if (dto.role === Role.PATIENT) {
      throw new BadRequestException('Patients register themselves or are registered from the Patients page');
    }
    if (dto.role === Role.DOCTOR && !dto.doctor) {
      throw new BadRequestException('Doctor accounts need a specialty and license number');
    }
    const email = dto.email.trim().toLowerCase();
    const mobile = normalizeMobile(dto.mobile);
    if (!mobile) throw new BadRequestException('Enter a valid Philippine mobile number, e.g. 09171234567');
    await this.assertUnique(email, mobile);

    const now = new Date();
    const user = await this.prisma.user.create({
      data: {
        role: dto.role,
        email,
        mobile,
        firstName: dto.firstName.trim(),
        lastName: dto.lastName.trim(),
        passwordHash: await bcrypt.hash(dto.password, 12),
        status: UserStatus.ACTIVE,
        emailVerifiedAt: now,
        mobileVerifiedAt: now,
        doctor: dto.role === Role.DOCTOR && dto.doctor ? { create: { ...dto.doctor } } : undefined,
      },
      select: userSelect,
    });
    await this.audit.log({ userId: actorId, action: 'CREATE', entity: 'User', entityId: user.id, details: { role: dto.role } });
    return user;
  }

  async update(id: string, dto: UpdateUserDto, actorId: string) {
    const user = await this.get(id);
    const email = dto.email?.trim().toLowerCase();
    const mobile = dto.mobile ? normalizeMobile(dto.mobile) : undefined;
    if (dto.mobile && !mobile) throw new BadRequestException('Enter a valid Philippine mobile number');
    await this.assertUnique(email, mobile ?? undefined, id);

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        firstName: dto.firstName?.trim(),
        lastName: dto.lastName?.trim(),
        email,
        mobile: mobile ?? undefined,
        doctor: dto.doctor && user.role === Role.DOCTOR ? { update: { ...dto.doctor } } : undefined,
      },
      select: userSelect,
    });
    await this.audit.log({ userId: actorId, action: 'UPDATE', entity: 'User', entityId: id, details: { fields: Object.keys(dto) } });
    return updated;
  }

  /** Deactivates without deleting history (FR-10.6). */
  async setActive(id: string, active: boolean, actorId: string) {
    if (id === actorId && !active) throw new BadRequestException('You cannot deactivate your own account');
    const user = await this.get(id);
    const updated = await this.prisma.user.update({
      where: { id },
      data: active
        ? { status: user.emailVerifiedAt ? UserStatus.ACTIVE : UserStatus.PENDING_VERIFICATION, deactivatedAt: null }
        : { status: UserStatus.INACTIVE, deactivatedAt: new Date(), refreshTokenHash: null },
      select: userSelect,
    });
    if (user.doctor) await this.prisma.doctor.update({ where: { id: user.doctor.id }, data: { isActive: active } });
    await this.audit.log({ userId: actorId, action: active ? 'ACTIVATE' : 'DEACTIVATE', entity: 'User', entityId: id });
    return updated;
  }

  async unlock(id: string, actorId: string) {
    const user = await this.get(id);
    if (user.status !== UserStatus.LOCKED) throw new BadRequestException('This account is not locked');
    const updated = await this.prisma.user.update({
      where: { id },
      data: { status: UserStatus.ACTIVE, failedLoginAttempts: 0, lockedAt: null },
      select: userSelect,
    });
    await this.audit.log({ userId: actorId, action: 'UNLOCK', entity: 'User', entityId: id });
    return updated;
  }

  async resetPassword(id: string, dto: AdminResetPasswordDto, actorId: string) {
    await this.get(id);
    await this.prisma.user.update({
      where: { id },
      data: { passwordHash: await bcrypt.hash(dto.password, 12), refreshTokenHash: null, failedLoginAttempts: 0 },
    });
    await this.audit.log({ userId: actorId, action: 'PASSWORD_RESET', entity: 'User', entityId: id });
    return { success: true };
  }

  private async assertUnique(email?: string, mobile?: string, excludeId?: string) {
    if (!email && !mobile) return;
    const clash = await this.prisma.user.findFirst({
      where: {
        id: excludeId ? { not: excludeId } : undefined,
        OR: [...(email ? [{ email }] : []), ...(mobile ? [{ mobile }] : [])],
      },
    });
    if (clash) throw new ConflictException('Another account already uses this email or mobile number');
  }
}
