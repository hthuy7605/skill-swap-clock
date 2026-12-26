import { z } from "zod";

/** Reject ASCII NUL bytes so invalid characters return HTTP 422 instead of Postgres 500. */
export function noNullBytes(schema: z.ZodString) {
  return schema.refine((value) => !value.includes("\0"), {
    message: "NUL characters are not allowed.",
  });
}
