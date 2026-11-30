import { z } from "zod";

const classId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/)
  .refine((id) => id !== "unassigned");
const external = {
  external_source: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,40}$/)
    .optional(),
  external_id: z.string().trim().min(1).max(128).optional(),
};
const paired = (value: { external_source?: string; external_id?: string }) =>
  Boolean(value.external_source) === Boolean(value.external_id);
export const classImportSchema = z
  .object({
    schema_version: z.literal(1),
    classes: z
      .array(
        z
          .object({
            id: classId,
            name: z.string().trim().min(1).max(60),
            ...external,
          })
          .strict()
          .refine(paired, "外部来源与标识须同时提供"),
      )
      .min(1)
      .max(30),
    students: z
      .array(
        z
          .object({
            id: z.string().regex(/^\d{2,6}$/),
            class_id: classId,
            ...external,
          })
          .strict()
          .refine(paired, "外部来源与标识须同时提供"),
      )
      .max(500),
  })
  .strict();
export type ClassImport = z.infer<typeof classImportSchema>;
export type ClassScope = { id: string; name: string };
export type ClassList = {
  classes: { id: string; name: string; students: number }[];
  unassigned: number;
};
