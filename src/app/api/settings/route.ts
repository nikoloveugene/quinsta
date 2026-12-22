import { NextResponse } from "next/server";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { refuseUnverified } from "@/lib/require-viewer";
import { readStore, updateStore } from "@/lib/store";

export async function GET(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  const store = await readStore();
  return NextResponse.json({
    settings: store.settings,
    llm: process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY
      ? "gemini"
      : process.env.OPENAI_API_KEY
        ? "openai"
        : process.env.ANTHROPIC_API_KEY
          ? "anthropic"
          : "mock",
    email: process.env.RESEND_API_KEY ? "resend" : "mock",
  });
}

export async function PUT(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const body = (await request.json()) as Partial<{
    businessName: string;
    ownerEmail: string;
    fromEmail: string;
    disclaimer: string;
    instructions: string;
    quoteTemplate: string;
    approvalMode: "owner-first" | "instant";
  }>;

  const store = await updateStore((current) => ({
    ...current,
    settings: {
      ...current.settings,
      businessName: body.businessName ?? current.settings.businessName,
      ownerEmail: body.ownerEmail ?? current.settings.ownerEmail,
      fromEmail: body.fromEmail ?? current.settings.fromEmail,
      disclaimer: body.disclaimer ?? current.settings.disclaimer,
      instructions: body.instructions ?? current.settings.instructions,
      quoteTemplate: body.quoteTemplate ?? current.settings.quoteTemplate,
      approvalMode: body.approvalMode ?? current.settings.approvalMode,
    },
  }));

  return NextResponse.json({ settings: store.settings });
}
