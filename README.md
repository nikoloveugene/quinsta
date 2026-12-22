# Quinsta

AI instant quote page for any business with a price book. One hosted page asks the customer the missing questions, writes an estimate from the shop price book and owner instructions, and emails the customer right away. The owner gets a copy.

The same page is reached two ways:

1. One line of code on a shop website.
2. A link the owner can put in an Instagram or Facebook bio.

If the price book cannot price the job, Quinsta does not invent a number.

The seeded demo uses a **sample landscaping price book** (mow, mulch, cleanup) so the customer page can quote immediately. That is example data, not the product category. The first time an owner opens Admin, Quinsta shows a short welcome and a three-step setup: pricing source files, a quote template, and owner instructions. After those are added, it generates the price book list only when AI is confident the source prices are accurate.

## Stack

- Next.js (App Router) + TypeScript
- Tailwind CSS + **daisyUI**
- Durable store: **Vercel Blob** when `BLOB_READ_WRITE_TOKEN` is set; otherwise Postgres on the published Grok Build app, and local PGlite in `.pglite/`
- Email: Resend when `RESEND_API_KEY` is set, otherwise mock inbox at `/admin/emails`
- Quotes: Gemini when `GEMINI_API_KEY` is set, otherwise OpenAI or Anthropic, otherwise a deterministic mock grounded on the price book
- Price book: AI reads uploaded pricing sources and writes the list only when it is confident the prices are clear. If the source is ambiguous, Quinsta asks follow-up questions in the owner setup chat and on the price book page. Mapped parser rows are not saved when the model is unsure, fails, or returns no priced items.
- Quote example file: with a model key, the extracted quote text is sent to the model and later quotes follow that stored layout. Without a key, the file is kept and the page says AI did not analyze it.

## Run locally

```bash
npm install
npm run dev
```

App: [http://127.0.0.1:4317](http://127.0.0.1:4317)

### Useful routes

| Route | Purpose |
|---|---|
| `/` | Product landing |
| `/quote` | Hosted customer conversation and estimate page |
| `/admin` | Owner overview, or first-time setup until the price book is ready |
| `/admin/price-book` | Owner instructions, quote example template, pricing source files, and quote rules |
| `/admin/inbox` | Quotes sent to customers (quality check) |
| `/admin/embed` | Website snippet and bio link |
| `/admin/emails` | Mock / logged emails |
| `/demo` | Sample shop website with the one-line snippet |

### Optional env

```bash
RESEND_API_KEY=       # real email; omit for mock inbox
GEMINI_API_KEY=       # preferred LLM for conversation, price-book analysis, and quote-template analysis
GEMINI_MODEL=         # optional Gemini model override; defaults to gemini-3.6-flash
OPENAI_API_KEY=       # LLM quotes; omit for mock engine
ANTHROPIC_API_KEY=    # alternative LLM
NEXT_PUBLIC_APP_URL=http://127.0.0.1:4317
# On Vercel, connect a private Blob store (BLOB_READ_WRITE_TOKEN / BLOB_STORE_ID)
# so quotes and emails persist across serverless invocations.
# On Grok Build, the published app uses its own Postgres database.
```

## Out of scope (this slice)

Auth platform, multi-vertical catalog, Jobber integrations, payments.
