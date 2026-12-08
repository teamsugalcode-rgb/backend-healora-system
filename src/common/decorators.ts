import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Role } from '@prisma/client';

export interface AuthUser {
  userId: string;
  role: Role;
  email: string;
  firstName: string;
  lastName: string;
  patientId: string | null;
  doctorId: string | null;
}

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ROLES_KEY = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user,
);

export const STAFF_ROLES: Role[] = [Role.DOCTOR, Role.RECEPTIONIST, Role.NURSE, Role.LAB_STAFF, Role.ADMIN];
export const CLINICAL_ROLES: Role[] = [Role.DOCTOR, Role.NURSE];
