/** Public beta: test money, tasks for points, and the $SMONEY airdrop the points compete for. */

export interface BetaTask { id: string; title: string; detail: string; points: number; href: string; required?: boolean }

export const BETA_TASKS: BetaTask[] = [
  { id: 'join', title: 'Join the beta', detail: 'Create your beta account.', points: 10, href: '/app' },
  { id: 'add_money', title: 'Add test money', detail: 'Make a test deposit from Add Money.', points: 15, href: '/app/add' },
  { id: 'first_send', title: 'Send your first payment', detail: 'Pay anyone by their @.', points: 20, href: '/app/send' },
  { id: 'three_people', title: 'Pay 3 different people', detail: 'Send to three different usernames.', points: 40, href: '/app/send' },
  { id: 'get_paid', title: 'Get paid', detail: 'Receive a payment from another beta user.', points: 25, href: '/app/request' },
  { id: 'request', title: 'Request money', detail: 'Ask someone to pay you.', points: 15, href: '/app/request' },
  { id: 'pay_link', title: 'Create a pay link', detail: 'Make a link anyone can pay.', points: 15, href: '/app/links' },
  { id: 'cash_out', title: 'Try a cash out', detail: 'Cash out test money to a bank or wallet.', points: 20, href: '/app/cashout' },
  { id: 'link_wallet', title: 'Link your airdrop wallet', detail: 'Sign with the wallet that should receive your prize. Required to win.', points: 30, href: '/app/airdrop', required: true },
];
export const BETA_MAX_POINTS = BETA_TASKS.reduce((a, t) => a + t.points, 0);
export const BETA_STARTING_BALANCE_USD = '500.00';
/** Most test money one beta top-up (Add money or a simulated deposit) can add. */
export const BETA_TOPUP_MAX_USD = 1000;

export const AIRDROP = {
  /** total prize pool in USD (paid in USDC) */
  poolUsd: 10_000,
  winners: 100,
  /** every winner gets the same amount */
  perWinnerUsd: 100,
  source: '$SMONEY creator fees',
} as const;
