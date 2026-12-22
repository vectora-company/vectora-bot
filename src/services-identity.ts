import { z } from "zod";
import { VERSION } from "./version.js";

const licenseSchema = z.object({
  valid: z.boolean(), tier: z.string().nullable().default(null), status: z.string().default("unknown"),
  reason: z.string(), expires_at: z.string().optional(),
});
export type ServicesLicense = z.infer<typeof licenseSchema>;

/** Services authenticates accounts; review data never leaves the Bot through this client. */
export class ServicesIdentity {
  private readonly endpoint: string;
  constructor(baseUrl: string, private readonly fetcher: (url: string, init: RequestInit) => Promise<Response> = fetch) {
    const url = new URL(baseUrl);
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
      || url.username || url.password || url.search || url.hash) throw new Error("Invalid Services URL");
    this.endpoint = url.toString().replace(/\/$/, "");
  }

  async validate(token: string): Promise<ServicesLicense> {
    if (!token.trim()) throw new Error("Vectora token is required");
    const response = await this.fetcher(`${this.endpoint}/license/validate`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, version: `vectora-bot/${VERSION}` }),
    });
    if (!response.ok) throw new Error("Services identity is unavailable");
    return licenseSchema.parse(await response.json());
  }

  async hasHosted(token: string): Promise<boolean> {
    const license = await this.validate(token);
    return license.valid && license.tier === "pro" && ["active", "trial"].includes(license.status);
  }
}
