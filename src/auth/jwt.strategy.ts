import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Role, UserStatus } from '@prisma/client';
import { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/decorators';

const ACTIVITY_WRITE_INTERVAL_MS = 60_000;

/**
 * Loads the user on every request so that deactivation takes effect immediately,
 * and enforces the inactivity timeout (NFR-1.4). Requests marked with the
 * "X-Background: 1" header (e.g. notification polling) do not count as activity.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    private config: ConfigService,
    private prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('jwt.accessSecret'),
      passReqToCallback: true,
    });
  }

  async validate(req: Request, payload: { sub: string }): Promise<AuthUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { patient: { select: { id: true } }, doctor: { select: { id: true } } },
    });
    if (!user || user.status !== UserStatus.ACTIVE) throw new UnauthorizedException('Access denied');

    const timeoutMin =
      user.role === Role.PATIENT
        ? this.config.get<number>('security.sessionTimeoutPatientMin')!
        : this.config.get<number>('security.sessionTimeoutStaffMin')!;
    const last = user.lastActivityAt?.getTime() ?? 0;
    const now = Date.now();
    if (now - last > timeoutMin * 60_000) {
      throw new UnauthorizedException('You were logged out after a period of inactivity.');
    }

    const background = req.headers['x-background'] === '1';
    if (!background && now - last > ACTIVITY_WRITE_INTERVAL_MS) {
      await this.prisma.user.update({ where: { id: user.id }, data: { lastActivityAt: new Date(now) } });
    }

    return {
      userId: user.id,
      role: user.role,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      patientId: user.patient?.id ?? null,
      doctorId: user.doctor?.id ?? null,
    };
  }
}
