import { BadRequestException, Injectable } from '@nestjs/common';
import { OtpPurpose } from '@prisma/client';
import { createHash, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { otpCode } from '../common/codes';

const TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;

const hash = (code: string) => createHash('sha256').update(code).digest('hex');

@Injectable()
export class OtpService {
  constructor(private prisma: PrismaService) {}

  /** Issues a fresh 6-digit code and invalidates any earlier unused code for the same purpose. */
  async issue(userId: string, purpose: OtpPurpose): Promise<string> {
    const code = otpCode();
    await this.prisma.$transaction([
      this.prisma.otp.updateMany({
        where: { userId, purpose, consumedAt: null },
        data: { consumedAt: new Date() },
      }),
      this.prisma.otp.create({
        data: { userId, purpose, codeHash: hash(code), expiresAt: new Date(Date.now() + TTL_MINUTES * 60_000) },
      }),
    ]);
    return code;
  }

  /** Checks a code without consuming it. Throws when wrong, expired, or used too often. */
  async check(userId: string, purpose: OtpPurpose, code: string) {
    const otp = await this.prisma.otp.findFirst({
      where: { userId, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp || otp.expiresAt < new Date()) {
      throw new BadRequestException('The code has expired. Request a new one.');
    }
    if (otp.attempts >= MAX_ATTEMPTS) {
      throw new BadRequestException('Too many wrong attempts. Request a new code.');
    }
    const ok = timingSafeEqual(Buffer.from(otp.codeHash), Buffer.from(hash(code)));
    if (!ok) {
      await this.prisma.otp.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
      throw new BadRequestException('The code is incorrect');
    }
    return otp.id;
  }

  async consume(otpId: string) {
    await this.prisma.otp.update({ where: { id: otpId }, data: { consumedAt: new Date() } });
  }

  async verify(userId: string, purpose: OtpPurpose, code: string) {
    await this.consume(await this.check(userId, purpose, code));
  }

  get ttlMinutes() {
    return TTL_MINUTES;
  }
}
