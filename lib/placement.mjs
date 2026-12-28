// One set of placement rules for the editor, the exported PDF and the Markdown profile.
export const projectSection = '项目经历';
export const canOwnProject = (c) =>
  c && !c.stale && ['工作经历', '实习经历', '教育经历'].includes(c.section);

export function placement(cards, profile = {}) {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const parents = new Map();
  const children = new Map();
  const blocked = new Map();
  for (const card of cards) {
    if (card.section !== projectSection) continue;
    if (!card.parent) {
      if (profile.standaloneProjects === false) blocked.set(card, '请在编辑选材中选择所属经历');
      continue;
    }
    const owner = byId.get(card.parent.id);
    if (!canOwnProject(owner) || owner.rev !== card.parent.rev) {
      blocked.set(card, '所属经历已变动，请重新核对归属');
      continue;
    }
    parents.set(card, owner);
    if (!children.has(owner)) children.set(owner, []);
    children.get(owner).push(card);
    if (!owner.selected) blocked.set(card, '请先勾选所属经历');
  }
  const included = (c) => c.selected && !c.stale && !blocked.has(c);
  const nested = (c) => children.get(c) || [];
  const top = cards.filter((c) => !parents.has(c));
  const ordered = top.flatMap((c) => [c, ...nested(c)]);
  const sections = new Map();
  for (const card of top.filter(included)) {
    if (!sections.has(card.section)) sections.set(card.section, []);
    sections.get(card.section).push({ card, projects: nested(card).filter(included) });
  }
  return { ordered, parents, blocked, included, sections };
}

// Never resurrect an unreviewed project simply because a previous job is selected again.
export function reconcileProjects(cards, profile) {
  const { blocked } = placement(cards, profile);
  let removed = 0;
  for (const c of blocked.keys()) {
    if (c.selected) removed++;
    c.selected = false;
  }
  return removed;
}
