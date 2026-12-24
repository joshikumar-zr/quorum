// Shared by the composer preview and the server. Never switch accounts or
// send the brief to a model just to choose a model.
export function autoModel(seat, route, { topic, context, mode, rounds, promptOnly }) {
  const base = seat.routes[route];
  const choices = seat.options?.[route];
  if (!choices || seat.pinned === route) return base;

  const brief = `${topic.trim()}\n${context}`;
  const complex = brief.length > 2000 ||
    (!promptOnly && (rounds >= 4 || ['architect', 'review', 'research', 'premortem'].includes(mode))) ||
    /\b(architectures?|algorithms?|optimis\w*|optimiz\w*|debug\w*|backtest\w*|trading|quantitative|statistical|simulations?|research|trade-offs?|multi-step)\b/i.test(brief);

  if (route === 'claude' && base === 'default') {
    const alias = complex ? 'opus' : 'sonnet';
    if (Object.hasOwn(choices, alias)) return alias;
  }
  if (route === 'agy' && complex) {
    const high = base.replace(/-medium$/, '-high');
    if (Object.hasOwn(choices, high)) return high;
  }
  return base;
}
