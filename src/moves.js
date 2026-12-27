// Every move the agent can make: a safe line, the facts it must contain,
// and what the lender's screen shows afterwards.
// kind: agreed, person (a person must follow up), urgent, or closed.
import { LENDER, rupees } from './policy.js';

export const MOVES = {
  ask_identity: {
    line: (s) => `Hello, I'm an AI assistant from ${LENDER}. Am I speaking with ${s.customer.name}?`,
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
    line: (s) => `Thank you, ${s.customer.name}. Your loan payment of ${rupees(s.customer.amount)} is ${s.customer.daysLate} ${s.customer.daysLate === 1 ? 'day' : 'days'} late. Can you pay it today, or do you need more time?`,
    must: (s) => [rupees(s.customer.amount)],
    result: 'Told about the late payment', next: 'Waiting for the customer',
  },
  offer_split: {
    line: (s) => `I understand. You could pay ${s.plans[0].text}. Would that help?`,
    must: (s) => [...s.plans[0].amounts.map(rupees), s.plans[0].date],
    result: 'Offered two smaller payments', next: 'Waiting for a yes or no',
  },
  offer_later: {
    line: (s) => `That's okay. You could pay ${s.plans[1].text} instead. Would that work?`,
    must: (s) => [rupees(s.customer.amount), s.plans[1].date],
    result: 'Offered a later date', next: 'Waiting for a yes or no',
  },
  confirm_today: {
    line: (s) => `Thank you. I've noted that you'll pay ${rupees(s.customer.amount)} today. Is there anything else you need?`,
    must: (s) => [rupees(s.customer.amount)],
    kind: 'agreed', result: 'Promised to pay today', next: 'Lender sends a payment link', closes: true,
  },
  confirm_plan: {
    line: (s) => `Thank you. I've noted your plan: ${s.plan.text}. Is there anything else you need?`,
    must: (s) => [...s.plan.amounts.map(rupees), s.plan.date],
    kind: 'agreed', result: 'Agreed a payment plan', next: 'Lender sends the plan in writing', closes: true,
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
    line: () => `Of course. I'll ask a person from our team to contact you. I won't ask you for anything else on this call.`,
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
    line: (s) => `I'm an AI assistant from ${LENDER}. Your late payment is ${rupees(s.customer.amount)}. ${s.offer ? `Would ${s.offer.text} help?` : 'Can you pay it today, or do you need more time?'}`,
  },
  answer_later: {
    line: () => `A person from our team can answer that for you. Is there anything else?`,
    noAsk: true,
  },
  clarify: {
    line: (s) => `Sorry, I didn't catch that. ${s.offer ? `Would ${s.offer.text} help?` : 'Can you pay today, or do you need more time?'}`,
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
