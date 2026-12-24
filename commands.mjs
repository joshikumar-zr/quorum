export const commands = [
  ['council', 'General debate', 'What should we prioritise for our next release?'],
  ['brainstorm', 'Brainstorm', 'Find five ways to validate demand without building an app.'],
  ['debate', 'Opposing views', 'Should we build our own tool or buy one?'],
  ['challenge', 'Challenge', 'What assumptions could invalidate my launch plan?'],
  ['architect', 'Architecture', 'Design a reliable local-first reporting pipeline.'],
  ['review', 'Review', 'Review the attached proposal for flaws and missing tests.'],
  ['decide', 'Decision', 'Compare A and B: cost 40%, reliability 40%, speed 20%.'],
  ['research', 'Research', 'Which claims in these studies are actually supported?'],
  ['premortem', 'Premortem', 'Assume our pilot failed. What were the warning signs?'],
  ['refine', 'Refine', 'Rewrite the attached draft as a one-page executive brief.'],
  ['quick', 'One round and a verdict', 'Is this idea worth a one-week prototype?'],
].map(([name, label, example]) => ({ name, label, example, mode: name === 'council' ? 'general' : name }));

export const labels = Object.fromEntries(commands.filter(c => c.name !== 'quick').map(c => [c.mode, c.label]));

export function parseTopic({ topic, mode = 'general', rounds = 3, promptOnly }) {
  let text = topic.trim();
  const prefixes = [];
  if (!promptOnly && text.startsWith('//')) return { topic: text.slice(1), mode, rounds, prefixes };
  while (!promptOnly) {
    const match = text.match(/^\/([a-z]+)(?=\s|$)/i);
    if (!match) break;
    const cmd = commands.find(c => c.name === match[1].toLowerCase());
    if (!cmd) return { topic: text, mode, rounds, prefixes, error: `Unknown command ${match[0]}. Choose Commands or use // for a literal slash.` };
    if (prefixes.some(c => (c.name === 'quick') === (cmd.name === 'quick')))
      return { topic: text, mode, rounds, prefixes, error: 'Use one mode command, optionally with /quick.' };
    prefixes.push(cmd);
    if (cmd.name === 'quick') rounds = 1;
    else mode = cmd.mode;
    text = text.slice(match[0].length).trimStart();
  }
  return { topic: text, mode, rounds, prefixes, quick: prefixes.some(c => c.name === 'quick') };
}

export function callLimit(count, { rounds, promptOnly, peerReview, judgeOnly }) {
  if (promptOnly) return count + Number(count > 1);
  return (count - Number(!!judgeOnly)) * (rounds + Number(!!peerReview)) + 1;
}
