# Saboot

**A refused health insurance claim in India, answered with proof from the family's own papers.** *Saboot* is Hindi for proof.

![Saboot on a real court case: the insurer's reason beside the words in the policy that answer it](docs/site.png)

The example cases work with no AI key: [run it](#run-it) in two commands.

## The problem

In 2024-25, insurers in India refused 29.51 lakh health claims worth Rs 11,412 crore ([IRDAI Annual Report 2024-25](docs/SOURCES.md)). Complaining to the Insurance Ombudsman is free, and in 2025-26 roughly half as many complaints about refused claims, across all kinds of insurance, were closed in the complainant's favour as were received that year.

But the family has to work out, from a refusal letter, a long policy and a hospital file, whether the refusal holds. A confident wrong answer hurts them either way: false hope costs months, and giving up costs the money.

## What Saboot does

1. Splits the refusal letter into its separate reasons.
2. Checks each reason against the policy, the hospital papers and the official rules in force on the day of the refusal, looking just as hard for what helps the insurer.
3. Argues against its own findings and drops the ones that do not survive.
4. Says plainly where the family stands: strong, arguable, harder, or "one more paper is needed", and names the paper.
5. Drafts the appeal. Every argued sentence has a quote behind it. Nothing is sent until the family approves that exact text.
6. Reads the insurer's reply and replans: a new reason is checked, a request for a paper is met, the same refusal again goes to the ombudsman, and silence starts the one month clock.
7. Prepares the ombudsman complaint, which the family files itself.

The page works in English and Hindi, and reads PDFs, photos and pasted text.

## How it avoids making things up

The AI only points at words. Ordinary code does the rest.

- **Every quote is looked up** word for word in the paper it is said to come from. If it is not there, it is thrown away and the report says so.
- **Dates and money are worked out by code**, and only from quotes that are really there.
- **Code decides the status of each reason.** The refusal letter cannot prove itself, and neither can the family's own statement.
- **A second AI call attacks the first one's findings.** It has to use a different real quote to knock one out.
- **Letters are checked sentence by sentence.** A sentence with no source, or with a date or amount that is not in its source, is removed.
- **When a paper is missing it says so** instead of guessing. An unreadable AI answer is retried once, then stops with an error.
- **Papers and emails are treated as data, never as instructions.**

```mermaid
flowchart LR
  P[Papers] --> H[Hide names and numbers]
  H --> R[AI: reasons and quotes]
  R --> Q[Code: find every quote, do dates and money]
  Q --> A[AI: argue against each finding]
  A --> D[Code: decide each reason]
  D --> L[AI drafts, code checks every sentence]
  L --> F{Family approves this exact text}
  F --> S[Send]
  S --> W[Read the reply, or wait one month]
  W -->|new reason| R
  W -->|same refusal or silence| O[Ombudsman complaint]
  W -->|paid| E[Closed when the family confirms]
```

## Scores

Tested on 39 published decisions of Indian courts, consumer commissions and insurance ombudsmen that were never looked at while building. The decision was taken out of the papers. Each case was run once per AI model, and the results are given as they came.

**Is the proof real?** Across all 78 runs Saboot showed 658 quotes. A separate search found every one of them in the paper it names. The code had already thrown out 6 that the AI gave and that could not be found.

**Does it guess who won?** About as often as the same AI asked directly, and no better. That is why Saboot shows proof and a next step, not odds.

| | Claude Sonnet, Saboot | Claude Sonnet, asked directly | Claude Haiku, Saboot | Claude Haiku, asked directly |
|---|---|---|---|---|
| First 21 cases, right side | 16 | 14 | 12 | 13 |
| Next 18 cases, right side | 11 | 12 | 12 | 13 |
| All 39 | **27** | **26** | **24** | **26** |

**What about its firm answers?** Most cases come back "arguable" or "one more paper is needed". When it was firm on the first 21 cases, it was right 4 times out of 6 with Sonnet and 2 out of 4 with Haiku. On four longer court cases, run three times each with Sonnet, it was firm 5 times and right once. That was too bold, so a firm answer now needs the code and the AI's own view of the whole case to agree, unless dates or an official rule settle it.

The 18 later cases were collected after that change, and [the scoring script](eval/fresh.ts) was committed before any result was known. Firm answers were right 4 times out of 7 with Sonnet and 3 out of 4 with Haiku. In all four misses the insurer's clause really was in the policy and the family was paid anyway. So the page now says "harder", not "weak", and tells the family that such cases have still been paid.

The cases and scripts are in [`eval/`](eval).

## Traces and scores in Future AGI

Every step of a run is recorded and sent to a self-hosted [Future AGI](https://github.com/future-agi/future-agi). It runs on GitHub's machines from [this workflow](.github/workflows/futureagi.yml), which installs it, sends the recorded runs, scores them there and saves the scores and screenshots.

Three checks, all plain code, so they need no AI key and give the same score every time ([`futureagi/evals.ts`](futureagi/evals.ts)):

| Check in Future AGI | Before the fix, 17 runs | After the fix, 17 runs |
|---|---|---|
| Every quote is really in the paper | 100% | 100% |
| No firm answer without proof | 100% | 100% |
| Agrees with the real decision (0 = firmly wrong, 0.5 = says it is open, 1 = firmly right) | 0.441 | **0.559** |
| Firm answers that were wrong | 5 of 8 | **0 of 2** |

**What the scores showed us.** The first two checks were perfect, and five answers were still firmly wrong. All five were court cases where the family won. The quotes were real, but Saboot stopped at the clause the insurer pointed to. We made two changes:

1. The second AI step must now look, for every clause the insurer relies on, for policy wording that can be read the family's way. The code checks that quote too. This opened four of the five.
2. A firm answer now needs the code and the AI's own view of the whole case to agree. This opened the fifth.

**What it cost.** Saboot is now firm less often. It was firmly right 3 times before and 2 times after, because the second change also opened one case where the refusal did stand. Most of the higher score comes from no longer being firmly wrong. These 17 are practice runs that were used to find the fault, with Claude Haiku. The fair test is the 18 later cases above, where some firm answers were still wrong.

The same court case, before and after:

![Before the fix: the check scores 0%](docs/futureagi/before.png)
![After the fix: the same check scores 50%, because Saboot now says the case is open](docs/futureagi/after.png)

One full run, timed live with Claude Sonnet, from reading the papers to replanning after the insurer's reply. It took 74 seconds.

![The steps of one full run, with their times](docs/futureagi/full-run.png)

In the before and after runs, the first AI step uses the same saved answers on both sides. The second step was asked again, because its question changed. Their times are not real AI times. The full run's times are. All 104 scores are in [docs/futureagi/scores.csv](docs/futureagi/scores.csv).

## Run it

Needs Node 22.18 or newer.

```sh
npm ci
npm start              # http://localhost:3000
```

To check new papers, copy `.env.example` to `.env`, add one AI key (Anthropic, OpenAI or Google Gemini) and start it again. `npm test` runs the tests.

With no key the site still opens, shows the saved examples, reads text PDFs and works out deadlines. Every setting is explained in [.env.example](.env.example). There is also a [Dockerfile](Dockerfile).

| Folder | What is in it |
|---|---|
| `src/` | `agent.ts` checks a claim, `judge.ts` decides, `papers.ts` finds quotes, `case.ts` runs the case over time, `letter.ts` writes and checks letters, `server.ts` serves the site |
| `web/` | The page, plain JavaScript with no build step |
| `rules/` | The official rules, copied word for word, with saved excerpts |
| `cases/` | Example cases: two invented, two rebuilt from published court orders with names changed |
| `eval/` | The test cases and the scoring |
| `futureagi/` | Sending runs to Future AGI and scoring them there |

Where each figure and rule comes from: [docs/SOURCES.md](docs/SOURCES.md).

## Limits

- This is information, not legal advice.
- It is not a predictor. On cases where the papers do not settle the matter, its guess is no better than asking the same AI directly. The 18 later cases were not a random draw: decisions that stated no policy wording were skipped, and refusals were searched for near the end to balance the set.
- Answers can differ between runs on the same papers, because the AI does not always pick the same quotes.
- The court cases were rebuilt from the published orders. The original letters and policies were not available.
- The demo sends letters to a test inbox only, never to a real insurer.
- The Hindi has not been reviewed by a Hindi speaker yet.
- Names the family gives, phone, Aadhaar and PAN numbers and email addresses are hidden before the AI checks the text. A photo or scanned page goes to the AI reader as it is.
- On a free Google Gemini key, Google may use and read what is sent. The site warns about this before an upload.
