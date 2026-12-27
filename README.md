# Fair Collect

An AI agent that talks to people about a late loan payment, and checks every sentence for fairness **before** it is spoken.

It confirms who is speaking, listens, and offers only plans the lender has approved. If someone has lost their job, is ill, disputes the debt or may be in danger, it stops asking for money and hands over to a person.

**Status:** practice calls work in the browser, by voice or by typing. The Twilio phone line is written and tested against a pretend Twilio, but not yet with a real phone call. Customers and amounts are made up, and no payments are taken.

## Run it

Needs [Node.js](https://nodejs.org) 22.9 or newer.

```
npm install
npm start
```

Open http://localhost:3000. With no AI key it runs in basic mode, which uses simple word matching.

**Talk with your voice** uses the microphone and voice built into Chrome or Edge, so it needs no phone account. The browser may send the sound to its maker (Google or Microsoft) to turn it into text, so use practice names only. Edge has natural voices for all seven languages; Chrome often lacks some, and reads Marathi with its Hindi voice.

To turn on the AI brain, copy `.env.example` to `.env`, then use one of these and restart:

- **Groq (free tier):** add a `GROQ_API_KEY` from https://console.groq.com. The free limits are small, so the agent uses basic mode when they run out.
- **Claude:** add an `ANTHROPIC_API_KEY`, or sign in and set `BRAIN=claude`:

```
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

The default model, Claude Opus 5.6, needs 30-day data retention on the Claude account.

## Languages

The agent speaks English, Hindi, Marathi, Tamil, Telugu, Kannada and Malayalam. It changes language when the customer does or asks, and the team sees an English copy of every sentence.

The guard reads only English, so in the other languages the AI works out the meaning but the agent speaks only fixed sentences from `src/languages.js`. **The translations were written by AI. A fluent speaker must check them before real use.** Without an AI key, a customer who speaks another script is passed to a person.

On the phone, English and Hindi are recognized together. For the other languages the customer first asks ("Tamil please"), or the team starts the call in that language.

## Connect the phone

1. Fill in the Twilio part of `.env` (each line has a note).
2. Give port 3001 a public https address, for example with a tunnel, and put it in `PUBLIC_URL`. Never expose port 3000: that is the team's private screen.
3. In Twilio, set your number's voice webhook to `PUBLIC_URL/twilio/voice` (POST), and its status callback to `PUBLIC_URL/twilio/status`.
4. Restart. People can now phone the number, and **Ring my phone** rings `TEST_PHONE`.

`PHONE_MODE=relay` uses Twilio Conversation Relay: live speech in mixed Hindi and English, and callers can interrupt. It needs an upgraded Twilio account. `PHONE_MODE=gather` is a simpler speak-then-listen mode.

Every request must carry Twilio's signature. The program rings only `TEST_PHONE`, and only from 8 am to 7 pm in the customer's time zone.

## How it works

1. **Understand:** the AI brain picks what the customer means and suggests a reply. Word lists also watch for job loss, danger, "stop calling" and someone else answering.
2. **Decide:** code, not the AI, chooses the next move and which plans are allowed.
3. **Guard:** the reply must pass eight checks. If one fails, a safe line is spoken instead and the blocked sentence is shown on the lender's screen.

| File | Job |
|---|---|
| `src/policy.js` | Customers and approved plans |
| `src/moves.js` | Every move and its safe line |
| `src/understand.js` | Word lists and basic mode |
| `src/languages.js` | The approved sentences and voices in each language |
| `src/guard.js` | The eight fairness checks |
| `src/call.js` | One call from start to finish |
| `src/brain.js` | The AI brain (Claude or Groq) |
| `src/phone.js` | The Twilio phone line |
| `src/store.js` | Saves calls on this computer |
| `src/server.js` | The private web server for the team's screen |
| `public/` | The team's screen: home, customers, live call, history and fairness reports |
| `public/voice.js` | Talking through the computer's microphone |

Run the tests with `npm test`.

## Limits

- The guard uses word rules in English. In other languages, safety comes from fixed sentences, so replies are less personal. It blocks replies it cannot read, but it is not proof of legal compliance.
- Saying "yes" is enough to confirm identity here. A real lender needs a stronger check.
- Calls are saved as plain text in `data/calls.json` on this computer, with no login. Use made-up customers only.

## License

MIT
