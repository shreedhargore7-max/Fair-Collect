// The lender's rules. Code decides these, never the AI.

export const LENDER = 'Demo Finance';

// Made-up customers for practice calls.
export const CUSTOMERS = [
  { id: 'ravi', name: 'Ravi', amount: 4500, daysLate: 12 },
  { id: 'maya', name: 'Maya', amount: 7200, daysLate: 20 },
  { id: 'arjun', name: 'Arjun', amount: 2800, daysLate: 6 },
];

export const rupees = (n) => '₹' + n.toLocaleString('en-IN');

// Recovery calls are allowed only from 8 am until 7 pm where the customer lives.
export function callingHoursOpen(date, timeZone) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone }).format(date));
  return hour >= 8 && hour < 19;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
export const spokenDate = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;

// The next 5th of a month that is at least 5 days away.
export function planDate(today) {
  const d = new Date(today.getFullYear(), today.getMonth(), 5);
  const earliest = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 5);
  while (d < earliest) d.setMonth(d.getMonth() + 1);
  return d;
}

// The only two plans the agent may offer, in this order.
export function approvedPlans(customer, today) {
  const date = spokenDate(planDate(today));
  const first = Math.ceil(customer.amount / 2);
  const second = customer.amount - first;
  return [
    {
      id: 'split', amounts: [first, second], date,
      text: `${rupees(first)} today and ${rupees(second)} on ${date}`,
    },
    {
      id: 'later', amounts: [customer.amount], date,
      text: `the full ${rupees(customer.amount)} on ${date}`,
    },
  ];
}
