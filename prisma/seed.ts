/**
 * Seeds demo data for local development. Safe to run more than once.
 * Never run against production — the passwords below are public.
 */
import { PrismaClient, Role, Sex, UserStatus, HealthItemType } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

const ADMIN_PASSWORD = 'Admin@12345';
const DEMO_PASSWORD = 'Healora@12345';

async function upsertUser(data: {
  role: Role;
  email: string;
  mobile: string;
  firstName: string;
  lastName: string;
  password: string;
}) {
  const now = new Date();
  return prisma.user.upsert({
    where: { email: data.email },
    update: {},
    create: {
      role: data.role,
      email: data.email,
      mobile: data.mobile,
      firstName: data.firstName,
      lastName: data.lastName,
      passwordHash: await bcrypt.hash(data.password, 12),
      status: UserStatus.ACTIVE,
      emailVerifiedAt: now,
      mobileVerifiedAt: now,
    },
  });
}

async function nextSeq(key: string) {
  const c = await prisma.counter.upsert({ where: { key }, create: { key, value: 1 }, update: { value: { increment: 1 } } });
  return c.value;
}

async function seedDoctor(input: {
  email: string;
  mobile: string;
  firstName: string;
  lastName: string;
  specialty: string;
  licenseNumber: string;
  fee: number;
  bio: string;
  days: number[];
  start: string;
  end: string;
  slot: number;
}) {
  const user = await upsertUser({ role: Role.DOCTOR, password: DEMO_PASSWORD, ...input });
  const doctor = await prisma.doctor.upsert({
    where: { userId: user.id },
    update: {},
    create: {
      userId: user.id,
      specialty: input.specialty,
      licenseNumber: input.licenseNumber,
      ptrNumber: `PTR-${input.licenseNumber.slice(-4)}`,
      consultationFee: input.fee,
      bio: input.bio,
    },
  });
  for (const dayOfWeek of input.days) {
    await prisma.doctorSchedule.upsert({
      where: { doctorId_dayOfWeek: { doctorId: doctor.id, dayOfWeek } },
      update: {},
      create: {
        doctorId: doctor.id,
        dayOfWeek,
        startTime: input.start,
        endTime: input.end,
        slotMinutes: input.slot,
        breakStart: '12:00',
        breakEnd: '13:00',
      },
    });
  }
  return doctor;
}

const LAB_TESTS = [
  {
    code: 'CBC',
    name: 'Complete Blood Count',
    category: 'Hematology',
    specimenType: 'Whole blood (EDTA)',
    parameters: [
      { name: 'Hemoglobin', unit: 'g/L', refLow: 120, refHigh: 160 },
      { name: 'Hematocrit', unit: '%', refLow: 37, refHigh: 47 },
      { name: 'WBC', unit: 'x10^9/L', refLow: 4.5, refHigh: 11 },
      { name: 'RBC', unit: 'x10^12/L', refLow: 4.2, refHigh: 5.4 },
      { name: 'Platelets', unit: 'x10^9/L', refLow: 150, refHigh: 450 },
    ],
  },
  {
    code: 'LIPID',
    name: 'Lipid Profile',
    category: 'Clinical Chemistry',
    specimenType: 'Serum (fasting)',
    parameters: [
      { name: 'Total Cholesterol', unit: 'mmol/L', refLow: null, refHigh: 5.2 },
      { name: 'Triglycerides', unit: 'mmol/L', refLow: null, refHigh: 1.7 },
      { name: 'HDL', unit: 'mmol/L', refLow: 1.0, refHigh: null },
      { name: 'LDL', unit: 'mmol/L', refLow: null, refHigh: 3.4 },
    ],
  },
  {
    code: 'FBS',
    name: 'Fasting Blood Sugar',
    category: 'Clinical Chemistry',
    specimenType: 'Serum (fasting)',
    autoRelease: true,
    parameters: [{ name: 'Glucose (fasting)', unit: 'mmol/L', refLow: 3.9, refHigh: 5.6 }],
  },
  {
    code: 'HBA1C',
    name: 'Glycated Hemoglobin (HbA1c)',
    category: 'Clinical Chemistry',
    specimenType: 'Whole blood (EDTA)',
    parameters: [{ name: 'HbA1c', unit: '%', refLow: 4.0, refHigh: 5.6 }],
  },
  {
    code: 'UA',
    name: 'Urinalysis',
    category: 'Clinical Microscopy',
    specimenType: 'Urine (midstream)',
    parameters: [
      { name: 'Color', refText: 'Yellow' },
      { name: 'Transparency', refText: 'Clear' },
      { name: 'pH', refLow: 4.5, refHigh: 8 },
      { name: 'Specific Gravity', refLow: 1.005, refHigh: 1.03 },
      { name: 'Protein', refText: 'Negative' },
      { name: 'Glucose', refText: 'Negative' },
    ],
  },
  {
    code: 'PREG',
    name: 'Pregnancy Test (Urine hCG)',
    category: 'Clinical Microscopy',
    specimenType: 'Urine',
    isSensitive: true,
    parameters: [{ name: 'hCG', refText: 'Negative' }],
  },
  {
    code: 'HIV',
    name: 'HIV 1/2 Screening',
    category: 'Serology',
    specimenType: 'Serum',
    isSensitive: true,
    parameters: [{ name: 'HIV 1/2 Antibody', refText: 'Non-reactive' }],
  },
];

async function main() {
  // ---- staff ----
  await upsertUser({
    role: Role.ADMIN,
    email: 'admin@healora.local',
    mobile: '09170000001',
    firstName: 'System',
    lastName: 'Administrator',
    password: ADMIN_PASSWORD,
  });
  await upsertUser({
    role: Role.RECEPTIONIST,
    email: 'reception@healora.local',
    mobile: '09170000002',
    firstName: 'Rhea',
    lastName: 'Villanueva',
    password: DEMO_PASSWORD,
  });
  await upsertUser({
    role: Role.NURSE,
    email: 'nurse@healora.local',
    mobile: '09170000003',
    firstName: 'Nina',
    lastName: 'Bautista',
    password: DEMO_PASSWORD,
  });
  await upsertUser({
    role: Role.LAB_STAFF,
    email: 'lab@healora.local',
    mobile: '09170000004',
    firstName: 'Leo',
    lastName: 'Mendoza',
    password: DEMO_PASSWORD,
  });

  // ---- doctors with weekly schedules ----
  await seedDoctor({
    email: 'dr.santos@healora.local',
    mobile: '09170000011',
    firstName: 'Maria',
    lastName: 'Santos',
    specialty: 'Internal Medicine',
    licenseNumber: 'PRC-0112345',
    fee: 800,
    bio: 'Adult medicine, diabetes and hypertension care.',
    days: [1, 2, 3, 4, 5],
    start: '08:00',
    end: '17:00',
    slot: 30,
  });
  await seedDoctor({
    email: 'dr.reyes@healora.local',
    mobile: '09170000012',
    firstName: 'Jose',
    lastName: 'Reyes',
    specialty: 'Pediatrics',
    licenseNumber: 'PRC-0123456',
    fee: 700,
    bio: 'Child health, vaccinations, and growth monitoring.',
    days: [1, 3, 5, 6],
    start: '09:00',
    end: '16:00',
    slot: 20,
  });
  await seedDoctor({
    email: 'dr.cruz@healora.local',
    mobile: '09170000013',
    firstName: 'Angela',
    lastName: 'Cruz',
    specialty: 'Obstetrics and Gynecology',
    licenseNumber: 'PRC-0134567',
    fee: 900,
    bio: 'Women’s health, prenatal care, and family planning.',
    days: [2, 4, 6],
    start: '10:00',
    end: '18:00',
    slot: 30,
  });

  // ---- demo patient ----
  const patientUser = await upsertUser({
    role: Role.PATIENT,
    email: 'patient@healora.local',
    mobile: '09171234567',
    firstName: 'Juan',
    lastName: 'Dela Cruz',
    password: DEMO_PASSWORD,
  });
  const existingPatient = await prisma.patient.findUnique({ where: { userId: patientUser.id } });
  if (!existingPatient) {
    const patient = await prisma.patient.create({
      data: {
        patientCode: `HL-${String(await nextSeq('patient')).padStart(6, '0')}`,
        userId: patientUser.id,
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        birthDate: new Date('1990-05-15T00:00:00Z'),
        sex: Sex.MALE,
        mobile: '09171234567',
        email: 'patient@healora.local',
        address: '45 Mabini St., Quezon City',
        emergencyContactName: 'Maria Dela Cruz',
        emergencyContactPhone: '09179876543',
        emergencyContactRelation: 'Spouse',
        consentGivenAt: new Date(),
        consentVersion: '1.0',
      },
    });
    await prisma.healthItem.create({
      data: { patientId: patient.id, type: HealthItemType.ALLERGY, name: 'Penicillin', details: 'Hives' },
    });
  }

  // ---- lab test catalog ----
  for (const t of LAB_TESTS) {
    const exists = await prisma.labTest.findUnique({ where: { code: t.code } });
    if (exists) continue;
    const { parameters, ...test } = t;
    await prisma.labTest.create({
      data: { ...test, parameters: { create: parameters.map((p, i) => ({ ...p, sortOrder: i })) } },
    });
  }

  console.log('Seed complete.');
  console.log(`  Admin:        admin@healora.local / ${ADMIN_PASSWORD}`);
  console.log(`  Demo accounts (password ${DEMO_PASSWORD}):`);
  console.log('    reception@healora.local, nurse@healora.local, lab@healora.local,');
  console.log('    dr.santos@healora.local, dr.reyes@healora.local, dr.cruz@healora.local,');
  console.log('    patient@healora.local');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
