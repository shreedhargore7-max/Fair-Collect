# Fair Collect

An AI agent that talks to people about a late loan payment, builds a payment plan they can really manage, and checks every sentence for fairness **before** it is spoken.

It confirms who is speaking, asks what the person can pay and when, and turns the answer into a plan inside the lender's limits. If someone has lost their job, is ill, disputes the debt or may be in danger, it stops asking for money and hands over to a person. If a promised payment does not come, it makes one kind follow-up call, then a person takes over.

**Status:** calls work in the browser, by voice or by typing. The Twilio phone line is written and tested against a pretend Twilio, but not yet with a real phone call. Customers and amounts are made up, and the payment page moves no real money.

## Run it

Needs [Node.js](https://nodejs.org) 22.9 or newer.

```
npm install
npm start
```

| Page | Address |
|---|---|
| The lender's private screen | http://localhost:3000 |
| The page for visitors and judges | http://localhost:3001/try |

With no AI key it runs in simple mode, which matches words instead of using AI.

**Talk with your voice** uses the microphone and voice built into Chrome or Edge, so it needs no phone account. The browser may send the sound to its maker (Google or Microsoft) to turn it into text, so use made-up details only. Edge has natural voices for all seven languages; Chrome often lacks some, and reads Marathi with its Hindi voice.

To turn on the AI brain, copy `.env.example` to `.env`, then use one of these and restart:

- **Groq (free tier):** add a `GROQ_API_KEY` from https://console.groq.com. The free limits are small, so the agent uses simple mode when they run out.
- **Claude:** add an `ANTHROPIC_API_KEY`, or sign in and set `BRAIN=claude`:

```
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

The default model, Claude Opus 5.6, needs 30-day data retention on the Claude account.

## From a list to a paid plan

1. **List.** Add an Excel or CSV file, or paste rows from a sheet. It needs headings, a name, the late amount, and the due date or days late. Phone, language, status and "do not call" columns are optional. The program shows who will be called, and who is left out and why. Ordinary code reads the list, not an AI.
2. **Plan rules.** On the same page, set the most payments in one plan, how many days it may take, the smallest first payment, and who customers can complain to. The agent never offers anything outside these rules.
3. **Calls.** Press start. The agent calls people by itself, longest late first, up to five at a time, each in their own language.
4. **Results.** See how much is paid, promised, or waiting for your team, and read any call with its fairness report.
5. **Follow-up.** When a promised date passes without the money, the agent can call once more. **Move to the promised date** shows this without waiting.

**Practice run** uses pretend customers with ready-made answers. It needs no phone and no AI. **Ring real phones** uses Twilio and rings only numbers listed in `TEST_PHONE` and `ALLOWED_PHONES`. It never rings someone twice in a day, someone who agreed, or someone who asked us to stop, and it pauses by itself outside 8 am to 7 pm or when calls fail.

During a conversation, the customer's name, late amount and words are sent to the AI service you chose, so check its data rules before using real customers.

## How it works

1. **Understand:** the AI works out what the customer means, how much they can pay, and when. Word lists also watch for job loss, danger, "stop calling" and someone else answering.
2. **Decide:** code, not the AI, chooses the next move and does the plan's arithmetic. It makes at most two offers, and the second never asks for more today. If no plan fits, a person takes over.
3. **Guard:** the reply must pass eight checks. If one fails, a safe line is spoken instead and the blocked sentence is shown in the report.

If the AI has not answered within three seconds on a phone call, simple mode answers instead.

| File | Job |
|---|---|
| `src/call.js` | One call from start to finish |
| `src/understand.js`, `src/facts.js` | Word lists, amounts and dates in what people say |
| `src/plans.js` | Builds a plan inside the lender's limits |
| `src/moves.js` | Every move and its safe line |
| `src/guard.js` | The eight fairness checks |
| `src/languages.js` | The approved sentences and voices in each language |
| `src/brain.js` | The AI brain (Claude or Groq) |
| `src/phone.js` | The Twilio phone line |
| `src/followup.js` | Promised payments, the payment page and follow-up calls |
| `src/list.js`, `src/runner.js` | Reads the customer list and makes the calls |
| `src/practice.js`, `src/policy.js` | Pretend customers, the lender's name and calling hours |
| `src/settings.js`, `src/store.js` | Saves the plan rules and the calls |
| `src/visit.js` | The public pages: `/try` and the payment page |
| `src/server.js` | The lender's private screen |
| `public/` | What the browser shows |

Run the tests with `npm test`.

## Languages

The agent speaks English, Hindi, Marathi, Tamil, Telugu, Kannada and Malayalam. It changes language when the customer does or asks, and the team sees an English copy of every sentence. The visitor page starts in English or Hindi.

The guard reads only English, so in the other languages the AI works out the meaning but the agent speaks only fixed sentences from `src/languages.js`. **The translations were written by AI. A fluent speaker must check them before real use.** Without an AI key, a customer who speaks another script is passed to a person.

On the phone, English and Hindi are recognized together. For the other languages the customer first asks ("Tamil please"), or the team starts the call in that language.

## Connect the phone

1. Fill in the Twilio part of `.env` (each line has a note).
2. In the Twilio Console, open Voice, Settings, Privacy & Security and accept the AI features addendum. Conversation Relay needs it, and an upgraded account.
3. Give port 3001 a public https address, for example with a tunnel, and put it in `PUBLIC_URL`. Never expose port 3000: that is the lender's private screen.
4. In Twilio, set your number's voice webhook to `PUBLIC_URL/twilio/voice` (POST), and its status callback to `PUBLIC_URL/twilio/status`.
5. Restart. The number appears on the visitor page, and **Ring my phone** rings `TEST_PHONE`.

People who phone the number pretend to be the made-up customer on the visitor page. The agent says a six-digit code first, and that code opens their report. A call lasts at most five minutes, and `LINE_MINUTES_A_DAY` and `CALLER_MINUTES_A_DAY` limit the cost.

`PHONE_MODE=relay` uses Twilio Conversation Relay: live speech in mixed Hindi and English, and callers can interrupt. `PHONE_MODE=gather` is a simpler speak-then-listen mode.

Every request must carry Twilio's signature. The program rings only `TEST_PHONE` and `ALLOWED_PHONES`, and only from 8 am to 7 pm in the customer's time zone.

## Put it online

Use a host that runs Node.js all the time (one that sleeps would miss calls) and gives a permanent disk.

1. Build with `npm install`, start with `npm start`.
2. Set `TEAM_PASSWORD` (12 letters or more). This switches to online mode: one address serves visitors at `/try` and the lender's screen at `/team`, which asks for the password. Any username works.
3. Set `DATA_DIR` to a folder on the permanent disk, so calls survive a restart.
4. Set `PUBLIC_URL` to the site's https address, plus the AI and Twilio settings from `.env.example`.

## Limits

- The guard uses word rules in English. In other languages, safety comes from fixed sentences, so replies are less personal. It blocks replies it cannot read, but it is not proof of legal compliance.
- Saying "yes" is enough to confirm identity here. A real lender needs a stronger check.
- The payment page is a pretend one. A real lender would connect its own payment provider.
- Calls are saved as plain text in one file. Use made-up customers only.
- Lists are limited to 300 people, and 5 calls at the same time. Thousands of calls a day would need a real database, hosting and Twilio limits to match.

## License

MIT
