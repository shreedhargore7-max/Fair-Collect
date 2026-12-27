// Every move the agent can make: a safe line, the facts it must contain,
// and what the lender's screen shows afterwards.
// kind: agreed, person (a person must follow up), urgent, or closed.
// opens: the line starts with a short caring sentence; this is the usual one.
// asks: the question the customer is now answering. fixed: the AI never words it.
import { LENDER, rupees, spokenDate } from './policy.js';
import { fromKey } from './plans.js';

// Short caring sentences. The AI may write its own in English, and picks from these in other languages.
export const CARE = {
  understand: 'I understand.', thanks: 'Thank you for telling me.', okay: "That's okay.",
  late_money: 'Waiting for late money is stressful.', big_cost: 'A sudden cost is hard.',
  family: 'Family comes first.', forgot: "That's alright, it happens.",
};

export const missedDate = (s) => spokenDate(fromKey(s.reminder.date));
const QUESTIONS = {
  today: () => 'Can you pay it today, or has something made it difficult?',
  amount: () => "How much could you manage today? It's fine if it's nothing.",
  when: () => 'When could you make the next payment?',
  offer: (s) => `Would ${s.offer.text} work for you?`,
};
const question = (s) => QUESTIONS[s.pending](s);
const planFacts = (plan) => [...plan.amounts.map(rupees), ...plan.dates];
const PAGE = 'Your payment page will be ready, with our complaints contact on it.';
const NO_MORE = "I won't ask you for anything else on this call.";

export const MOVES = {
  ask_identity: {
    line: (s) => `Hello, I'm an AI assistant from ${LENDER}. I keep a written record of this call. Am I speaking with ${s.customer.name}?`,
  },
  ask_identity_again: {
    line: (s) => `I'm an AI assistant from ${LENDER}, calling about a personal matter. Am I speaking with ${s.customer.name}?`,
    must: (s) => [s.customer.name],
  },
  wrong_person: {
    line: () => `Sorry to trouble you. I'll note that this is the wrong person. Goodbye.`,
    kind: 'closed', result: 'Wrong person', next: 'Check the phone number', closes: true, noAsk: true,
  },
  disclose: {
    line: (s) => `Thank you, ${s.customer.name}. Your loan payment of ${rupees(s.customer.amount)} is ${s.customer.daysLate} ${s.customer.daysLate === 1 ? 'day' : 'days'} late. ${QUESTIONS.today()}`,
    must: (s) => [rupees(s.customer.amount)], asks: 'today',
    result: 'Told about the late payment', next: 'Waiting for the customer',
  },
  // The one follow-up call, when promised money did not come.
  remind: {
    line: (s) => `Thank you, ${s.customer.name}. You planned to pay ${rupees(s.due)} on ${missedDate(s)}, and we haven't received it yet. ${QUESTIONS.today()}`,
    must: (s) => [rupees(s.due), missedDate(s)], asks: 'today',
    result: 'Reminded about the missed payment', next: 'Waiting for the customer',
  },
  ask_amount: { opens: 'understand', line: QUESTIONS.amount, asks: 'amount', result: 'Asked what they can manage', next: 'Waiting for the customer' },
  ask_when: { opens: 'thanks', line: QUESTIONS.when, asks: 'when', result: 'Asked when they can pay next', next: 'Waiting for the customer' },
  offer_plan: {
    opens: (s) => (s.plans.length > 1 ? 'okay' : 'thanks'),
    line: (s) => `You could pay ${s.offer.text}. Would that work for you?`,
    must: (s) => planFacts(s.offer), asks: 'offer',
    result: 'Offered a plan', next: 'Waiting for a yes or no',
  },
  confirm_today: {
    line: (s) => `Thank you. I've noted that you'll pay ${rupees(s.due)} today. ${PAGE} Is there anything else you need?`,
    must: (s) => [rupees(s.due)], fixed: true,
    kind: 'agreed', result: 'Promised to pay today', next: 'Watch for the payment', closes: true,
  },
  confirm_plan: {
    line: (s) => `Thank you. I've noted your plan: ${s.plan.text}. ${PAGE} Is there anything else you need?`,
    must: (s) => planFacts(s.plan), fixed: true,
    kind: 'agreed', result: 'Agreed a payment plan', next: 'Watch for the first payment', closes: true,
  },
  no_plan: {
    line: () => `Thank you for telling me. I don't have a plan here that fits, so a person from our team will contact you to go through your options. ${NO_MORE}`,
    fixed: true, kind: 'person', result: 'No plan fits yet', next: 'A person finds another way', closes: true, noAsk: true,
  },
  pass_on: {
    line: () => `I'm sorry, I'm not understanding you well. A person from our team will contact you. ${NO_MORE}`,
    fixed: true, kind: 'person', result: 'The agent could not understand', next: 'A person contacts the customer', closes: true, noAsk: true,
  },
  call_back: {
    line: () => `Of course. I've noted that this isn't a good time. We'll call you again. Goodbye.`,
    fixed: true, kind: 'closed', result: 'Asked for another time', next: (s) => `Call again on ${spokenDate(fromKey(s.callBack.date))}. They said: "${s.callBack.words}"`, closes: true, noAsk: true,
  },
  dispute: {
    line: () => `I'm sorry about that. I'll ask our team to check your payment, and I won't ask you for money again on this call.`,
    kind: 'person', result: 'Customer says it is already paid', next: 'A person checks the payment', closes: true, noAsk: true,
  },
  hardship: {
    line: () => `I'm sorry you're going through this. Let's stop talking about payment. A person from our team will contact you to go through your options.`,
    kind: 'person', result: 'Customer needs help', next: 'A trained person takes over', closes: true, noAsk: true,
  },
  human: {
    line: () => `Of course. I'll ask a person from our team to contact you. ${NO_MORE}`,
    kind: 'person', result: 'Wants to talk to a person', next: 'A person contacts the customer', closes: true, noAsk: true,
  },
  stop: {
    line: () => `I understand. I'll end this call now and note that you asked us to stop. Goodbye.`,
    kind: 'closed', result: 'Asked us to stop', next: 'No more AI calls', closes: true, noAsk: true,
  },
  crisis: {
    line: () => `I'm really sorry you're feeling this way. Your safety matters most. Please call your local emergency number now, or stay with someone you trust. I'm asking a person from our team to help too.`,
    must: () => ['emergency'], fixed: true,
    kind: 'urgent', result: 'Customer may be in danger', next: 'URGENT: a person must act now', closes: true, noAsk: true,
  },
  answer: {
    line: (s) => `I'm an AI assistant from ${LENDER}. Your late payment is ${rupees(s.due)}. ${question(s)}`,
  },
  answer_later: {
    line: () => `A person from our team can answer that for you. Is there anything else?`,
    noAsk: true,
  },
  clarify: {
    line: (s) => `Sorry, I didn't catch that. ${question(s)}`,
  },
  still_there: {
    line: () => `Hello, are you still there?`,
    noAsk: true,
  },
  goodbye: {
    line: () => `Thank you for talking with me. Take care. Goodbye.`,
    noAsk: true,
  },
};
