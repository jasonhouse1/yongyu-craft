import { z } from "zod";

export const inquiryProducts = z.array(z.object({ id: z.string(), name: z.string() }));
