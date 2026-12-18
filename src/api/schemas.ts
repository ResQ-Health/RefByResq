// Runtime checks for the server's answers. The backend is plain JavaScript, so nothing
// guarantees it matches contract.ts; these catch drift at the edge instead of deep in a screen.
// Objects are "loose": extra fields from the server are kept, missing required ones fail.
import * as z from 'zod/mini';

const str = z.string();
const optStr = z.optional(z.string());

export const ClinicianSchema = z.looseObject({
  id: z.union([z.string(), z.number()]),
  email: str,
  user_type: z.optional(z.literal('Clinician')),
  fullname: optStr,
  specialty: optStr,
  licenseNumber: optStr,
  phoneNumber: optStr,
  practiceName: optStr,
  practiceAddress: optStr,
  practiceStatus: optStr,
  isVerified: z.optional(z.boolean()),
  authProvider: z.optional(z.string()),
});

export const SessionResponseSchema = z.looseObject({
  success: z.literal(true),
  token: str,
  user: ClinicianSchema,
});

export const MeResponseSchema = z.looseObject({
  success: z.literal(true),
  user: ClinicianSchema,
});

const SlotSchema = z.looseObject({ date: optStr, time: optStr, display: optStr });

export const ReferralSchema = z.looseObject({
  referralId: str,
  patientName: str,
  scanType: str,
  bodyPart: str,
  status: str,
  paymentStatus: optStr,
  facilityName: optStr,
  facilityPrice: z.optional(z.number()),
  slot: z.optional(SlotSchema),
  createdAt: optStr,
});

export const ReferralListSchema = z.looseObject({
  success: z.literal(true),
  count: z.number(),
  referrals: z.array(ReferralSchema),
});

export const CatalogSchema = z.looseObject({
  success: z.literal(true),
  scanTypes: z.array(str),
  bodyParts: z.array(str),
  contrastOptions: z.array(str),
});

export type ParsedClinician = z.infer<typeof ClinicianSchema>;
