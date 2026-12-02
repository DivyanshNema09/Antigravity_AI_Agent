# Opportunity Radar

**Opportunity Radar** helps Indian college students discover **currently open** internships, hackathons, competitions, scholarships, fellowships, and open-source programs matched to their profile using live web data.

It combines **TinyFish Search & Fetch** for live web discovery and clean page extraction with **Google Gemini** (`@google/genai`) for intent understanding, result triage, and structured opportunity extraction—streamed live to the UI via Server-Sent Events (SSE).

---

## Setup in 4 Steps

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Add your API keys to `.env.local`**
   Copy `.env.example` to `.env.local` and fill in your keys:
   ```bash
   TINYFISH_API_KEY=your_tinyfish_api_key_here
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-2.5-flash
   ```

3. **Test the 20 trusted sources**
   ```bash
   npm run test:sources
   ```
   This fetches all 20 source URLs with TinyFish Fetch and prints a table showing status (`ok`, `thin`, `failed`), character count, and a 120-character preview.

4. **Run the app**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Adding or Removing Sources

All 20 trusted sources live in [`config/sources.ts`](./config/sources.ts). Each entry has:

```ts
{
  name: "Devfolio",
  url: "https://devfolio.co/hackathons",
  domain: "devfolio.co",
  category: "Hackathons", // Internships | Hackathons | Competitions | Scholarships | Fellowships | Open Source
  jsHeavy: false,
}
```

- **To add a source**: append a new entry to `TRUSTED_SOURCES` in `config/sources.ts`.
- **To remove a source**: delete or comment out its entry in `TRUSTED_SOURCES`.

> **Note on `jsHeavy` sources:** Sources marked `jsHeavy: true` (such as Hack2skill, DoraHacks, Unstop, Kaggle, and Buddy4Study) rely heavily on client-side rendering or dynamic hydration, so they may return thin text with TinyFish Fetch. They are prime candidates for upgrading to the **TinyFish Agent API** in a future version.
