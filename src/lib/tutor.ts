/**
 * Scripted answers to learner questions. This is keyword matching over a fixed list,
 * NOT an AI model. Unknown questions get an honest "I can't answer that yet".
 */
interface Intent { keys: RegExp; answer: string }

const INTENTS: Intent[] = [
  { keys: /what will i learn|what (is|are) (this|we)|learn/, answer: 'We will write one sale in a sales book: what you sold, how many, what one cost you, what you sold one for. Then you will work out revenue, total cost and profit, and try one on your own.' },
  { keys: /tuber/, answer: 'A tuber is one whole yam, the way you buy it in the market.' },
  { keys: /separate|why.*(box|column)|same box/, answer: 'If you write the total in the price box, you cannot see how many you sold or what one costs. Separate boxes let you check your work and spot mistakes.' },
  { keys: /net profit|net/, answer: 'Net profit is what remains after ALL your costs: the goods, transport, rent, levies, and so on. Today we only take away the cost of the goods, which gives gross profit.' },
  { keys: /gross|profit|gain/, answer: 'Gross profit is revenue minus the cost of the goods you sold. It is what you gained before other expenses like transport or rent.' },
  { keys: /revenue|money (came )?in|sales total/, answer: 'Revenue is all the money customers paid you. It is not all yours to keep, because you spent money buying the goods.' },
  { keys: /multiply|times|why.*x/, answer: 'Each yam brings two thousand naira. Five yams bring two thousand, five times over. Multiplying is a quick way to add the same amount many times.' },
  { keys: /unit cost|cost price|what.*paid/, answer: 'Unit cost is what you paid for ONE item, before you sold it.' },
  { keys: /unit (selling )?price|selling price/, answer: 'Unit selling price is what the customer paid you for ONE item.' },
  { keys: /excel|spreadsheet|libre/, answer: 'This book is a practice book inside Sabi. When you save it as CSV, you can open it in Excel, LibreOffice or Google Sheets. The Desktop helper can also guide you over a real spreadsheet.' },
  { keys: /calculator|calculate/, answer: 'You can use a calculator or your phone. Sabi checks the numbers you type.' },
  { keys: /don'?t understand|confus|lost|i no understand|no sabi/, answer: 'No wahala. Press "Show me" to see the picture again, or "Slower" to hear it slowly. You can also draw on the board to count.' },
  { keys: /who are you|are you (an )?ai|robot|real/, answer: 'I am Sabi, a learning helper. Right now my answers come from a fixed lesson script, not from an AI model.' },
];

export function answerQuestion(q: string, _stepId: string): string {
  const s = q.toLowerCase();
  for (const i of INTENTS) if (i.keys.test(s)) return i.answer;
  return "Sorry, I can't answer that yet. I only know this sales-book lesson for now. Try asking about revenue, profit, unit cost or why we multiply.";
}
