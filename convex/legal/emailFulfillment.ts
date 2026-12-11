/* eslint-disable @typescript-eslint/no-explicit-any */
import { action, internalAction } from "../_generated/server";
import { requireServiceOrAccessAction, serviceSecretArg } from "../lib/serviceAuth";
import { v } from "convex/values";
import { getAssureBaseUrl, getBaseUrl } from "../lib/env";
import { sendViaResendOrThrow } from "../lib/resend";
import { EMAIL_TEMPLATES } from "../lib/emailTemplates";
import { memberBrandFields, memberDocumentPrefix } from "../lib/memberBrand";
import { escapeHtml } from "../lib/sanitize";

/**
 * Email Fulfillment Actions
 *
 * Member-facing membership emails. All HTML lives in lib/emailTemplates.ts so
 * the debug tester renders exactly what members receive.
 *
 * Required env vars: RESEND_API_KEY
 */

/**
 * Per-brand overrides for white-label sites (see the `sites` table). Every
 * action takes an optional `brand`; anything left unset falls back to the Ideal
 * defaults, so existing callers are unaffected.
 */
const IDEAL_DEFAULTS = {
  name: "Ideal Oral Health",
  fromEmail: "noreply@getidealoh.com",
  replyToEmail: "support@getidealoh.com",
  supportEmail: "support@getidealoh.com",
  supportPhone: "(844) 679-9367",
} as const;

const brandArg = {
  ...memberBrandFields,
  name: v.optional(v.string()),
  fromName: v.optional(v.string()),
  fromEmail: v.optional(v.string()),
  replyToEmail: v.optional(v.string()),
  supportEmail: v.optional(v.string()),
  supportPhone: v.optional(v.string()),
};

type BrandOverride = {
  name?: string;
  fromName?: string;
  fromEmail?: string;
  replyToEmail?: string;
  supportEmail?: string;
  supportPhone?: string;
};

/**
 * Resolve the sender and rewrite the rendered template for a brand. With no
 * override this is a no-op (the Resend helper's default sender is used), so
 * the Ideal emails go out exactly as the templates render them.
 */
function applyBrand(
  brand: BrandOverride | undefined,
  rendered: { subject: string; html: string },
): { subject: string; html: string; from?: string; replyTo?: string } {
  if (!brand) return rendered;
  const name = brand.name ?? IDEAL_DEFAULTS.name;
  const supportEmail = brand.supportEmail ?? IDEAL_DEFAULTS.supportEmail;
  const supportPhone = brand.supportPhone ?? IDEAL_DEFAULTS.supportPhone;
  const rewrite = (text: string, html = false) =>
    text
      .replace(/Ideal Oral Health|Ideal Health/g, () => html ? escapeHtml(name) : name)
      .replace(/support@getidealoh\.com/g, () => html ? escapeHtml(supportEmail) : supportEmail)
      .replace(/\(844\) 679-9367/g, () => html ? escapeHtml(supportPhone) : supportPhone);
  return {
    subject: rewrite(rendered.subject),
    html: rewrite(rendered.html, true),
    from: `${brand.fromName ?? name} <${brand.fromEmail ?? IDEAL_DEFAULTS.fromEmail}>`,
    replyTo: brand.replyToEmail ?? IDEAL_DEFAULTS.replyToEmail,
  };
}

/**
 * Send Member Fulfillment Packet Email
 *
 * Generates the fulfillment packet and membership agreement PDFs, then sends
 * them to the member with both attached.
 *
 * The PDFs are rendered in Node, not in Convex: callers in Next.js pass them
 * pre-rendered (pdfBase64/agreementPdfBase64); otherwise this fetches the
 * Next.js route /api/generate-fulfillment-pdf.
 *
 * Required env vars:
 *   RESEND_API_KEY
 *   NEXT_PUBLIC_APP_URL  (e.g. https://getidealoh.com)
 *   INTERNAL_API_SECRET  (shared secret with Next.js – omit in dev to skip auth)
 */
export const sendFulfillmentPacketEmail = action({
  args: {
    serviceSecret: serviceSecretArg,
    // Member data used to personalise the PDF and email body
    memberName: v.string(),
    memberFirstName: v.string(),
    memberEmail: v.string(),
    memberId: v.string(),
    planName: v.string(),
    groupCode: v.string(),
    effectiveDate: v.string(),
    // Optional fields
    subscriberId: v.optional(v.string()),
    term: v.optional(v.string()),
    memberAddress: v.optional(v.string()),
    periodicCharge: v.optional(v.string()),
    processingFee: v.optional(v.string()),
    memberServicesPhone: v.optional(v.string()),
    memberWebsite: v.optional(v.string()),
    // Per-member network URLs — forwarded to PDF so the card back matches the dashboard
    networks: v.optional(v.object({
      careington: v.object({ name: v.string(), memberUrl: v.string() }),
      dialCare:   v.object({ name: v.string(), memberUrl: v.string() }),
      toothlens:  v.object({ name: v.string(), memberUrl: v.string() }),
    })),
    // Allows callers to override the app base URL (useful in tests / staging)
    appUrl: v.optional(v.string()),
    // Which body to wrap the packet PDFs in. The attachments are identical —
    // only the message differs, e.g. the benefits-ready nudge for members who
    // enrolled but never signed in.
    templateId: v.optional(v.union(v.literal("fulfillment-packet"), v.literal("benefits-ready"))),
    // Live set-password link, for the benefits-ready body.
    activationUrl: v.optional(v.string()),
    // Pre-rendered PDFs (base64). Next.js callers such as the Stripe webhook
    // render in-process and pass them here, because a Convex→Next fetch is the
    // request Vercel Deployment Protection blocks. Omit to render via the route.
    pdfBase64: v.optional(v.string()),
    agreementPdfBase64: v.optional(v.string()),
    // Optional per-brand overrides — all fall back to the Ideal defaults
    brand: v.optional(v.object(brandArg)),
  },
  handler: async (ctx: any, args: any) => {
    // Sends mail from our domain: our servers (webhooks, scheduled sends) or staff only.
    await requireServiceOrAccessAction(ctx, args.serviceSecret, ["support.use", "members.edit", "eligibility.manage"]);
    const baseUrl = args.appUrl ?? getBaseUrl();

    // ── Step 1: generate the PDFs ─────────────────────────────────────────────
    const pdfPayload = {
      memberName: args.memberName,
      memberFirstName: args.memberFirstName,
      memberEmail: args.memberEmail,
      memberId: args.memberId,
      subscriberId: args.subscriberId,
      groupCode: args.groupCode,
      planName: args.planName,
      effectiveDate: args.effectiveDate,
      term: args.term,
      memberAddress: args.memberAddress,
      periodicCharge: args.periodicCharge,
      processingFee: args.processingFee,
      memberServicesPhone: args.memberServicesPhone,
      memberWebsite: args.memberWebsite,
      networks: args.networks,
      brand: args.brand,
    };

    const pdfHeaders: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const internalSecret = process.env.INTERNAL_API_SECRET;
    if (internalSecret) {
      pdfHeaders["Authorization"] = `Bearer ${internalSecret}`;
    }

    let pdfBase64: string = args.pdfBase64;
    let agreementPdfBase64: string = args.agreementPdfBase64;
    if (!pdfBase64 || !agreementPdfBase64) {
      const pdfResponse = await fetch(
        `${baseUrl}/api/generate-fulfillment-pdf`,
        {
          method: "POST",
          headers: pdfHeaders,
          body: JSON.stringify(pdfPayload),
        }
      );

      if (!pdfResponse.ok) {
        const errText = await pdfResponse.text();
        throw new Error(
          `PDF generation failed (${pdfResponse.status}): ${errText}`
        );
      }

      ({ pdf: pdfBase64, agreementPdf: agreementPdfBase64 } = await pdfResponse.json());
    }

    // ── Step 2: send via Resend with both PDFs attached ───────────────────────
    const templateId = args.templateId ?? "fulfillment-packet";
    const body = {
      memberFirstName: args.memberFirstName,
      memberId: args.memberId,
      planName: args.planName,
      effectiveDate: args.effectiveDate,
      groupCode: args.groupCode,
      memberServicesPhone: args.memberServicesPhone ?? "(844) 679-9367",
      portalUrl: baseUrl,
      brand: args.brand,
    };
    const rendered =
      templateId === "benefits-ready"
        ? EMAIL_TEMPLATES["benefits-ready"].render({ ...body, activationUrl: args.activationUrl })
        : EMAIL_TEMPLATES["fulfillment-packet"].render(body);

    return await sendViaResendOrThrow({
      to: args.memberEmail,
      ...applyBrand(args.brand, rendered),
      attachments: [
        {
          filename: `${memberDocumentPrefix(args.brand)}_Membership_Packet.pdf`,
          content: pdfBase64,
        },
        {
          filename: `${memberDocumentPrefix(args.brand)}_Membership_Agreement.pdf`,
          content: agreementPdfBase64,
        },
      ],
      tags: [{ name: "category", value: templateId }],
    });
  },
});

/**
 * Send Ideal Health Essentials Welcome Packet Email
 *
 * Generates the Essentials welcome packet (with the Balance for Life letter
 * appended) and the membership agreement, then sends both to the member.
 *
 * Mirrors sendFulfillmentPacketEmail — the PDFs are rendered by the Next.js
 * route so @react-pdf/renderer runs in Node.
 *
 * Required env vars:
 *   RESEND_API_KEY
 *   NEXT_PUBLIC_APP_URL  (e.g. https://getidealoh.com)
 *   INTERNAL_API_SECRET  (shared secret with Next.js – omit in dev to skip auth)
 */
export const sendEssentialsPacketEmail = action({
  args: {
    serviceSecret: serviceSecretArg,
    memberName: v.string(),
    memberFirstName: v.string(),
    memberEmail: v.string(),
    essentialsMemberNumber: v.string(),
    essentialsGroupNumber: v.string(),
    bflMemberCode: v.optional(v.string()),
    planName: v.string(),
    effectiveDate: v.string(),
    // Optional fields
    coverageType: v.optional(v.string()),
    term: v.optional(v.string()),
    memberAddress: v.optional(v.string()),
    periodicCharge: v.optional(v.string()),
    appUrl: v.optional(v.string()),
    // Pre-rendered PDFs (base64) — see sendFulfillmentPacketEmail.
    pdfBase64: v.optional(v.string()),
    agreementPdfBase64: v.optional(v.string()),
    // Optional per-brand overrides — all fall back to the Ideal defaults
    brand: v.optional(v.object(brandArg)),
    /** "bfl" for standalone Balance for Life, "rx" for AssureVantage Rx; defaults to the full Essentials packet. */
    program: v.optional(v.union(v.literal("essentials"), v.literal("bfl"), v.literal("rx"))),
    /** AssureVantage Rx site the member enrolled on ("mmarx", "allstaff"); links point there. */
    rxSite: v.optional(v.string()),
  },
  handler: async (ctx: any, args: any) => {
    // Sends mail from our domain: our servers (webhooks, scheduled sends) or staff only.
    await requireServiceOrAccessAction(ctx, args.serviceSecret, ["support.use", "members.edit", "eligibility.manage"]);
    const baseUrl = args.appUrl ?? getBaseUrl();
    const isBfl = args.program === "bfl";
    const isRx = args.program === "rx";

    // ── Step 1: generate the PDFs ─────────────────────────────────────────────
    const pdfPayload = {
      program: args.program,
      rxSite: args.rxSite,
      memberName: args.memberName,
      memberFirstName: args.memberFirstName,
      memberEmail: args.memberEmail,
      essentialsMemberNumber: args.essentialsMemberNumber,
      essentialsGroupNumber: args.essentialsGroupNumber,
      bflMemberCode: args.bflMemberCode,
      planName: args.planName,
      coverageType: args.coverageType,
      effectiveDate: args.effectiveDate,
      term: args.term,
      memberAddress: args.memberAddress,
      periodicCharge: args.periodicCharge,
      brand: args.brand,
    };

    const pdfHeaders: Record<string, string> = { "Content-Type": "application/json" };
    const internalSecret = process.env.INTERNAL_API_SECRET;
    if (internalSecret) {
      pdfHeaders["Authorization"] = `Bearer ${internalSecret}`;
    }

    let pdfBase64: string = args.pdfBase64;
    let agreementPdfBase64: string = args.agreementPdfBase64;
    if (!pdfBase64 || !agreementPdfBase64) {
      const pdfResponse = await fetch(`${baseUrl}/api/generate-essentials-pdf`, {
        method: "POST",
        headers: pdfHeaders,
        body: JSON.stringify(pdfPayload),
      });

      if (!pdfResponse.ok) {
        const errText = await pdfResponse.text();
        throw new Error(`Essentials PDF generation failed (${pdfResponse.status}): ${errText}`);
      }

      ({ pdf: pdfBase64, agreementPdf: agreementPdfBase64 } = await pdfResponse.json());
    }

    // ── Step 2: send via Resend with both PDFs attached ───────────────────────
    const rendered = isRx
      ? EMAIL_TEMPLATES["rx-fulfillment-packet"].render({
          memberFirstName: args.memberFirstName,
          essentialsMemberNumber: args.essentialsMemberNumber,
          planName: args.planName,
          effectiveDate: args.effectiveDate,
          memberServicesPhone: "844-433-2502",
          // AssureVantage Rx members are never sent to getidealoh.com, the default base URL.
          portalUrl: args.appUrl ?? getAssureBaseUrl(),
          rxSite: args.rxSite,
        })
      : isBfl
      ? EMAIL_TEMPLATES["bfl-fulfillment-packet"].render({
          memberFirstName: args.memberFirstName,
          essentialsMemberNumber: args.essentialsMemberNumber,
          bflMemberCode: args.bflMemberCode,
          planName: args.planName,
          effectiveDate: args.effectiveDate,
          memberServicesPhone: "844-433-2502",
          portalUrl: baseUrl,
        })
      : EMAIL_TEMPLATES["essentials-fulfillment-packet"].render({
          memberFirstName: args.memberFirstName,
          essentialsMemberNumber: args.essentialsMemberNumber,
          essentialsGroupNumber: args.essentialsGroupNumber,
          bflMemberCode: args.bflMemberCode,
          planName: args.planName,
          coverageType: args.coverageType ?? "Employee",
          effectiveDate: args.effectiveDate,
          memberServicesPhone: "844-433-2502",
          portalUrl: baseUrl,
        });
    const filePrefix = isRx ? "AssureVantage_Rx" : args.brand?.name ? `${memberDocumentPrefix(args.brand)}_${isBfl ? "Balance_for_Life" : "Essentials"}` : isBfl ? "Ideal_Health_Balance_for_Life" : "Ideal_Health_Essentials";

    return await sendViaResendOrThrow({
      to: args.memberEmail,
      ...applyBrand(args.brand, rendered),
      attachments: [
        {
          filename: `${filePrefix}_Welcome_Packet.pdf`,
          content: pdfBase64,
        },
        {
          filename: `${filePrefix}_Membership_Agreement.pdf`,
          content: agreementPdfBase64,
        },
      ],
      tags: [{ name: "category", value: isRx ? "rx-packet" : isBfl ? "bfl-packet" : "essentials-packet" }],
    });
  },
});

export const sendMembershipWelcomeEmail = internalAction({
  args: {
    memberName: v.string(),
    memberEmail: v.string(),
    planName: v.string(),
    effectiveDate: v.string(),
    memberId: v.string(),
    appUrl: v.optional(v.string()),
    // Optional per-brand overrides — all fall back to the Ideal defaults
    brand: v.optional(v.object(brandArg)),
  },
  handler: async (_ctx: any, args: any) => {
    const rendered = EMAIL_TEMPLATES.welcome.render({
      memberName: args.memberName,
      planName: args.planName,
      effectiveDate: args.effectiveDate,
      memberId: args.memberId,
      portalUrl: args.appUrl ?? getBaseUrl(),
    });

    return await sendViaResendOrThrow({
      to: args.memberEmail,
      ...applyBrand(args.brand, rendered),
      tags: [{ name: "category", value: "welcome" }],
    });
  },
});

export const sendMembershipConfirmationEmail = internalAction({
  args: {
    memberName: v.string(),
    memberEmail: v.string(),
    memberId: v.string(),
    planName: v.string(),
    groupCode: v.string(),
    effectiveDate: v.string(),
    processingFee: v.optional(v.string()),
    billingAmount: v.optional(v.string()),
    // Optional per-brand overrides — all fall back to the Ideal defaults
    brand: v.optional(v.object(brandArg)),
  },
  handler: async (_ctx: any, args: any) => {
    const rendered = EMAIL_TEMPLATES.confirmation.render({
      memberName: args.memberName,
      memberId: args.memberId,
      planName: args.planName,
      groupCode: args.groupCode,
      effectiveDate: args.effectiveDate,
      processingFee: args.processingFee,
      billingAmount: args.billingAmount,
    });

    return await sendViaResendOrThrow({
      to: args.memberEmail,
      ...applyBrand(args.brand, rendered),
      tags: [{ name: "category", value: "confirmation" }],
    });
  },
});

export const sendMembershipCancelledEmail = action({
  args: {
    serviceSecret: serviceSecretArg,
    memberName: v.string(),
    memberEmail: v.string(),
    memberId: v.string(),
    // Optional per-brand overrides — all fall back to the Ideal defaults
    brand: v.optional(v.object(brandArg)),
  },
  handler: async (ctx: any, args: any) => {
    // Sends mail from our domain: our servers (webhooks, scheduled sends) or staff only.
    await requireServiceOrAccessAction(ctx, args.serviceSecret, ["support.use", "members.edit", "eligibility.manage"]);
    const rendered = EMAIL_TEMPLATES.cancelled.render({
      memberName: args.memberName,
      memberId: args.memberId,
    });

    return await sendViaResendOrThrow({
      to: args.memberEmail,
      ...applyBrand(args.brand, rendered),
      tags: [{ name: "category", value: "cancelled" }],
    });
  },
});

/**
 * Send Eligibility "Set Your Password" Welcome Email
 *
 * Sent to a member who has been provisioned through the eligibility pipeline
 * (employer / sponsor list-bill). Contains the Clerk invitation URL the
 * member must click to choose a password and complete sign-in.
 *
 * This replaces Clerk's default invitation email so we control the
 * branding and Careington/DialCare compliance language.
 *
 * Required env vars: RESEND_API_KEY
 */
export const sendEligibilityWelcomeSetPasswordEmail = action({
  args: {
    serviceSecret: serviceSecretArg,
    memberName: v.string(),
    memberEmail: v.string(),
    invitationUrl: v.string(),
    sponsorName: v.optional(v.string()),
    appUrl: v.optional(v.string()),
    // Optional per-brand overrides — all fall back to the Ideal defaults
    brand: v.optional(v.object(brandArg)),
  },
  handler: async (ctx: any, args: any) => {
    // Sends mail from our domain: our servers (webhooks, scheduled sends) or staff only.
    await requireServiceOrAccessAction(ctx, args.serviceSecret, ["support.use", "members.edit", "eligibility.manage"]);
    const rendered = EMAIL_TEMPLATES["eligibility-set-password"].render({
      memberName: args.memberName,
      invitationUrl: args.invitationUrl,
      sponsorName: args.sponsorName,
      portalUrl: args.appUrl ?? getBaseUrl(),
    });

    return await sendViaResendOrThrow({
      to: args.memberEmail,
      ...applyBrand(args.brand, rendered),
      tags: [{ name: "category", value: "eligibility-set-password" }],
    });
  },
});
