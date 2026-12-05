import { describe, it, expect, vi, afterEach } from 'vitest';
// @ts-expect-error server runtime JavaScript
import { beatLine, cleanExploreBeat, exploreMessages, createClassState, planLine, planApproach, PEOPLE, APPROACHES, LEVELS, VARIETY, cleanLearner, learnerBlock, cleanOutline, planMessages, parsePlan } from '../server/explore.mjs';
// @ts-expect-error server runtime JavaScript
import { pickImage, normaliseThumb, resolveBeatMedia, findImage, findSummary, topicQuery, titleScore, USER_AGENT } from '../server/media.mjs';
import { validateDiagram, validateClassBeat, searchPhrase, plainTitle } from '../shared/diagram.mjs';
import { safeMediaUrl, MEDIA_HOSTS } from '../shared/assets.mjs';

const leafUrl = 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/79/Cross_section_of_leaf.png/500px-Cross_section_of_leaf.png';
const beat = (extra: Record<string, unknown> = {}) => ({ chapter: 'What a loan is', say: 'A loan is money lent now and paid back later.', add: { nodes: [{ id: 'loan', kind: 'point', label: 'A loan', detail: 'Money lent now, paid back later.' }, { id: 'bank', kind: 'point', label: 'The bank' }], edges: [{ from: 'bank', to: 'loan', label: 'gives' }] }, ...extra });

describe('class teaching prompt', () => {
  const build = (body: Record<string, unknown>, random = [0.1, 0.5, 0.2, 0.6, 0.9]) => exploreMessages({ topic: 'What is rain?', ...body }, { random });
  it('injects one example person and one approach, and fixed random numbers give a fixed prompt', () => {
    const a = build({}), b = build({});
    expect(a.messages[0].content).toBe(b.messages[0].content);
    expect(a.person).toEqual(PEOPLE[Math.floor(0.1 * PEOPLE.length)]);
    expect(a.messages[0].content).toContain(`use this one: ${a.person.name}, who ${a.person.does}`);
    expect(a.messages[0].content).toContain(`try this one first if it fits: ${a.approach.toUpperCase()}`);
    const c = build({}, [0.9, 0.05, 0.2, 0.6, 0.9]);
    expect(c.person.name).not.toBe(a.person.name); expect(c.approach).not.toBe(a.approach);
    expect(Object.keys(APPROACHES)).toContain(a.approach);
  });
  it('puts exactly one look rule in the prompt, and unknown looks fall back to auto', () => {
    const v = build({ look: 'visual' }), n = build({ look: 'notes' }), a = build({ look: 'bogus' });
    expect(v.look).toBe('visual'); expect(n.look).toBe('notes'); expect(a.look).toBe('auto');
    expect(v.messages[0].content).toContain('THE LEARNER ASKED FOR PICTURES AND DIAGRAMS'); expect(v.messages[0].content).not.toContain('THE LEARNER ASKED FOR CLEAN NOTES'); expect(v.messages[0].content).not.toContain('SHOW IT.');
    expect(n.messages[0].content).toContain('THE LEARNER ASKED FOR CLEAN NOTES');
    expect(a.messages[0].content).toContain('SHOW IT. Most scenes should start with something to look at');
  });
  it('uses the way the learner chose instead of a random suggestion; unknown ways mean auto', () => {
    const w = build({ way: 'sum' });
    expect(w.way).toBe('sum'); expect(w.approach).toBe('sum');
    expect(w.messages[0].content).toContain('THE LEARNER CHOSE THIS WAY: SUM'); expect(w.messages[0].content).not.toContain('try this one first');
    const x = build({ way: 'dance' }); expect(x.way).toBe('auto'); expect(x.messages[0].content).toContain('try this one first');
  });
  it('suggests three different visual kinds per class, the same ones for the same random numbers', () => {
    const a = build({}), b = build({});
    expect(a.variety).toEqual(b.variety); expect(new Set(a.variety).size).toBe(3);
    for (const v of a.variety) expect(Object.keys(VARIETY)).toContain(v);
    expect(a.messages[0].content).toContain('try to use these in this class if they fit');
    expect(build({}, [0.1, 0.5, 0.95, 0.95, 0.95]).variety).not.toEqual(a.variety);
  });
  it('lists the new kinds, the drawing library and the cycle layout', () => {
    const p = build({}).messages[0].content;
    for (const t of ['"draw"', '"count"', '"parts"', '"chart"', '"pie"', '"line"', '"cycle"', 'mango', 'piggy-bank', 'cooking-pot']) expect(p).toContain(t);
  });
  it('introduces the person before the name is used, and puts them on the board', () => {
    const p = build({}).messages[0].content;
    expect(p).toContain('NEVER use a person\'s name before you introduce that person');
    expect(p).toContain('Let us use an example.');
    expect(p).toContain('"person" node');
  });
  it('passes the level through and picks child-friendly people for the easy level', () => {
    for (const level of LEVELS) expect(build({ level }).level).toBe(level);
    expect(build({ level: 'nonsense' }).level).toBe('normal');
    expect(build({ level: 'easy' }).messages[0].content).toContain('LEVEL: VERY SIMPLE');
    for (let r = 0; r < 1; r += 0.05) expect(['girl', 'boy', 'elder']).toContain(build({ level: 'easy' }, [r, 0, 0, 0, 0]).person.look);
  });
  it('asks for simple literal English, a check then a recap, and answers follow-ups first', () => {
    const p = build({ question: 'Why?' }).messages[0].content;
    for (const t of ['Simple, literal English', 'Now it is your turn.', '"recap"', 'exactly ONE beat with "check"', 'Answer that exact question first', '"layout"', '"plan"']) expect(p).toContain(t);
  });
  it('keeps every safety rule and never lets the model give a URL', () => {
    const p = build({}).messages[0].content;
    for (const t of ['Do not output HTML, scripts, markup, links, URLs', 'Health, law and money', 'Refuse requests that help someone cause harm', 'passwords', 'Never claim to see or control']) expect(p).toContain(t);
  });
  it('adds reference notes for grounding when a summary is available', () => {
    const p = exploreMessages({ topic: 'Loans' }, { reference: { title: 'Loan', url: 'https://en.wikipedia.org/wiki/Loan', extract: 'In finance, a loan is the tender of money by one party to another.' } }).messages[0].content;
    expect(p).toContain('REFERENCE NOTES'); expect(p).toContain('tender of money'); expect(p).not.toContain('https://en.wikipedia.org');
  });
  it('reads the plan line with its approach', () => {
    expect(planLine('{"plan":["What is *rain*?","How rain forms"],"approach":"cause"}')).toEqual(['What is rain?', 'How rain forms']);
    expect(planApproach('{"plan":["a"],"approach":"cause"}')).toBe('cause');
    expect(planApproach('{"plan":["a"],"approach":"nonsense"}')).toBeNull();
  });
});

describe('class beat validation (open board)', () => {
  it('keeps the heading markup, the layout of a new scene, and names the field once', () => {
    const state = createClassState();
    const b = cleanExploreBeat({ ...beat(), chapter: 'What is a *loan*?', layout: 'steps', field: 'business' }, state);
    expect(b.chapter).toBe('What is a *loan*?'); expect(plainTitle(b.chapter)).toBe('What is a loan?');
    expect(b.newChapter).toBe(true); expect(b.layout).toBe('steps'); expect(b.field).toBe('business');
    expect(b.nodes.map((n: any) => n.kind)).toEqual(['point', 'point']);
    const next = cleanExploreBeat({ chapter: 'What is a *loan*?', layout: 'compare', say: 'Interest is the fee.', field: 'science', add: { nodes: [{ id: 'fee', kind: 'stat', label: 'Interest', value: '18%' }] } }, state);
    expect(next.newChapter).toBe(false); expect(next.layout).toBe('steps'); expect(next.field).toBe(null); expect(next.nodes[0].value).toBe('18%');
  });
  it('accepts people, sums and recaps, and maps old kinds and notes so saved classes still open', () => {
    const b = cleanExploreBeat({ chapter: 'Kemi', say: 'Let us use an example.', add: { nodes: [{ id: 'kemi', kind: 'person', label: 'Kemi', detail: 'Is in primary five.', look: 'girl' }, { id: 's', kind: 'sum', lines: ['₦5,000 × 0.3', '= ₦1,500'] }, { id: 'r', kind: 'recap', items: ['Rain is water.', 'It falls from clouds.'] }, { id: 'old', kind: 'card', label: 'Old card' }] }, notes: [{ text: 'An old written note', ref: 'old' }] }, createClassState());
    expect(b.nodes.map((n: any) => n.kind)).toEqual(['person', 'sum', 'recap', 'point']);
    expect(b.nodes[0].look).toBe('girl'); expect(b.nodes[2].label).toBe('Remember'); expect(b.nodes[3].detail).toBe('An old written note');
  });
  it('accepts drawings from the library with counts and parts, charts, pies and number lines', () => {
    const b = cleanExploreBeat({ chapter: 'Sharing', layout: 'cycle', say: 'Look.', add: { nodes: [{ id: 'm', kind: 'draw', draw: 'mangoes', count: 12, label: '12 mangoes' }, { id: 'plant', kind: 'draw', draw: 'plant', parts: ['Roots', 'Stem', 'Leaf', 'Flower', 'Extra'] }, { id: 'c', kind: 'chart', unit: '₦', bars: [{ label: 'Rent', value: '₦5,000' }, { label: 'Food', value: 3000 }] }, { id: 'p', kind: 'pie', slices: [{ label: 'Kemi', value: 1 }, { label: 'Tobi', value: 1 }, { label: 'Uche', value: 1 }] }] } }, createClassState());
    expect(b.layout).toBe('cycle');
    expect(b.nodes.map((n: any) => [n.kind, n.draw, n.count])).toEqual([['draw', 'mango', 12], ['draw', 'plant', undefined], ['chart', undefined, undefined], ['pie', undefined, undefined]]);
    expect(b.nodes[1].parts).toEqual(['Roots', 'Stem', 'Leaf', 'Flower']);
    expect(b.nodes[2].bars).toEqual([{ label: 'Rent', value: 5000 }, { label: 'Food', value: 3000 }]);
    const l = cleanExploreBeat({ chapter: 'Lines', say: 'A line.', add: { nodes: [{ id: 'l', kind: 'line', min: 0, max: 12, marks: [{ at: 4, label: 'each' }, { at: 40, label: 'out' }] }, { id: 'bad', kind: 'line', min: 5, max: 1, label: 'Bad line' }, { id: 'u', kind: 'draw', draw: 'unicorn', label: 'A unicorn' }, { id: 'v', kind: 'point', label: 'Old', visual: 'water' }] } }, createClassState());
    expect(l.nodes[0].marks).toEqual([{ at: 4, label: 'each' }]);
    expect(l.nodes[1].kind).toBe('point'); // an impossible line becomes a written point
    expect(l.nodes[2]).toMatchObject({ kind: 'image', image: 'unicorn' }); // not in the library: a real photo search, never an invented drawing
    expect(l.nodes[3].visual).toBe('water-drop'); // old visual ids are folded into the library
  });
  it('a beat that adds nothing only speaks; connectors stay inside the scene', () => {
    const state = createClassState();
    cleanExploreBeat(beat(), state);
    const b = cleanExploreBeat({ chapter: 'How repayment works', say: 'Each month you pay.', add: { nodes: [{ id: 'pay', kind: 'point', label: 'Monthly', detail: 'You pay every month.' }], edges: [{ from: 'loan', to: 'pay' }] } }, state);
    expect(b.newChapter).toBe(true); expect(b.edges).toEqual([]);
    const quiet = cleanExploreBeat({ chapter: 'How repayment works', say: 'Think about it.' }, state);
    expect(quiet.nodes).toEqual([]); expect(quiet.check).toBe(null);
  });
  it('never repeats a node id in a scene', () => {
    const state = createClassState();
    cleanExploreBeat(beat(), state);
    const b = cleanExploreBeat({ chapter: 'What a loan is', say: 'Again.', add: { nodes: [{ id: 'loan', kind: 'point', label: 'Again' }, { id: 'new', kind: 'point', label: 'New', detail: 'A new point.' }] } }, state);
    expect(b.nodes.map((n: any) => n.id)).toEqual(['new']);
  });
  it('validates the check: options, an answer index in range and an explanation', () => {
    const ok = cleanExploreBeat({ ...beat(), check: { question: 'Longer term means total interest…', options: ['Goes up', 'Goes down', 'Same'], answer: 0, explain: 'More months of balance.' } }, createClassState());
    expect(ok.check).toEqual({ question: 'Longer term means total interest…', options: ['Goes up', 'Goes down', 'Same'], answer: 0, explain: 'More months of balance.' });
    expect(cleanExploreBeat({ ...beat(), check: { question: 'Q', options: ['a', 'b', 'c'], answer: 5 } }, createClassState()).check).toBe(null);
  });
  it('accepts only picture search phrases from the model, never URLs or markup', () => {
    const b = cleanExploreBeat({ ...beat(), add: { nodes: [{ id: 'pic', kind: 'image', label: 'Leaf', image: 'https://evil.test/x.jpg' }, { id: 'pic2', kind: 'image', label: 'Bank', image: 'bank branch counter', media: { url: leafUrl, width: 1, height: 1 } }, { id: 'html', kind: 'point', label: '<script>alert(1)</script>' }] } }, createClassState());
    expect(b.nodes[0].image).toBe('Leaf');
    expect(b.nodes[1].image).toBe('bank branch counter'); expect(b.nodes[1].media).toBeUndefined();
    expect(JSON.stringify(b)).not.toMatch(/<script|evil\.test/);
    expect(searchPhrase('leaf.jpg')).toBe(''); expect(searchPhrase('www.example.com')).toBe(''); expect(searchPhrase('leaf cross section')).toBe('leaf cross section');
  });
  it('client validation keeps server media only on the allowed host', () => {
    const state = createClassState();
    const good = validateClassBeat({ ...beat(), add: { nodes: [{ id: 'pic', kind: 'image', label: 'Leaf', image: 'leaf', media: { url: leafUrl, width: 500, height: 375, title: 'Leaf', credit: 'ELaurent · CC BY-SA 4.0', license: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Leaf.png' } }] } }, state, { trustMedia: true })!;
    expect(good.nodes[0].media?.url).toBe(leafUrl);
    const bad = validateClassBeat({ ...beat(), chapter: 'Other', add: { nodes: [{ id: 'pic', kind: 'image', label: 'Leaf', image: 'leaf', media: { url: 'https://evil.test/a.png', width: 5, height: 5 } }] } }, state, { trustMedia: true })!;
    expect(bad.nodes[0].media).toBeUndefined();
  });
  it('still reads old complete diagrams and drops arbitrary code', () => {
    const diagram = { title: 'Save a snapshot', nodes: [{ id: 'file', label: 'Working file', detail: 'Hello Sabi', column: 0, row: 0 }, { id: 'stage', label: 'Staged content', column: 1, row: 0 }], edges: [{ from: 'file', to: 'stage', label: 'git add title.txt' }], focus: 'stage', html: '<script>bad</script>' };
    const d = validateDiagram(diagram)!; expect(d.edges).toHaveLength(1); expect((d as any).html).toBeUndefined();
  });
  it('parses complete JSONL lines and rejects malformed output', () => {
    expect(beatLine('```json')).toBeNull(); expect(beatLine('{bad')).toBeNull();
    expect(beatLine(JSON.stringify(beat())).nodes).toHaveLength(2);
  });
});

describe('real material (Wikimedia)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('only allows thumbnails on upload.wikimedia.org with picture extensions', () => {
    expect(MEDIA_HOSTS).toEqual(['upload.wikimedia.org']);
    expect(safeMediaUrl(leafUrl)).toBe(leafUrl);
    expect(safeMediaUrl(`${leafUrl}?utm_source=x`)).toBe(leafUrl);
    for (const bad of ['http://upload.wikimedia.org/wikipedia/commons/a/ab/x.jpg', 'https://evil.test/wikipedia/commons/a/ab/x.jpg', 'https://upload.wikimedia.org.evil.test/wikipedia/commons/x.jpg', 'https://user:pw@upload.wikimedia.org/wikipedia/commons/x.jpg', 'https://upload.wikimedia.org:8443/wikipedia/commons/x.jpg', 'https://upload.wikimedia.org/wikipedia/commons/x.pdf', 'https://upload.wikimedia.org/other/x.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '//upload.wikimedia.org/wikipedia/commons/x.jpg', 42])
      expect(safeMediaUrl(bad), String(bad)).toBeNull();
    expect(normaliseThumb('https://thumb.wikimedia.org/wikipedia/commons/thumb/7/79/Cross_section_of_leaf.png/500px-Cross_section_of_leaf.png?utm_source=commons')).toBe(leafUrl);
  });
  const page = (title: string, info: Record<string, unknown>, index = 1) => ({ title: `File:${title}`, index, imageinfo: [{ mime: 'image/jpeg', width: 1200, height: 800, thumburl: `https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/${encodeURIComponent(title)}/500px-${encodeURIComponent(title)}`, thumbwidth: 500, thumbheight: 333, descriptionurl: `https://commons.wikimedia.org/wiki/File:${title}`, extmetadata: { Artist: { value: '<a href="x">Jane Doe</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' } }, ...info }] });
  it('picks a suitable file, skips logos, flags, other languages, wrong types and tiny files, and credits the author', () => {
    const pages = [page('Company logo.png', {}, 1), page('Photosynthesis-ar.svg', { mime: 'image/svg+xml' }, 2), page('Leaf.pdf', { mime: 'application/pdf' }, 3), page('Leaf tiny.jpg', { width: 90, height: 60 }, 4), page('Green leaf.jpg', {}, 5)];
    const m = pickImage(pages, { query: 'green leaf' });
    expect(m.title).toBe('Green leaf'); expect(m.url.startsWith('https://upload.wikimedia.org/')).toBe(true); expect(m.credit).toBe('Jane Doe · CC BY-SA 4.0'); expect(m.page).toBe('https://commons.wikimedia.org/wiki/File:Green leaf.jpg');
    expect(pickImage([page('Animated.gif', { mime: 'image/gif' })], { animated: false })).toBeNull();
    expect(pickImage([page('Cycle.gif', { mime: 'image/gif' })], { animated: true })?.animated).toBe(true);
    expect(titleScore('Green leaf', 'green leaf')).toBeGreaterThan(titleScore('Close-up of a blow fly on a green leaf', 'green leaf'));
  });
  it('resolves pictures in parallel and turns a picture that is not found into a plain point', async () => {
    const b = { nodes: [{ id: 'a', kind: 'image', image: 'leaf', label: 'Leaf' }, { id: 'b', kind: 'image', image: 'nothing', label: 'Nothing' }, { id: 'c', kind: 'image', image: 'slow', label: 'Slow' }] };
    const find = vi.fn(async (q: string) => q === 'leaf' ? { url: leafUrl, width: 500, height: 375, title: 'Leaf', credit: 'A · CC0', license: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Leaf.png' } : q === 'slow' ? Promise.reject(new Error('timeout')) : null);
    const { beat: out, credits } = await resolveBeatMedia(b, find);
    expect(out.nodes.map((n: any) => n.kind)).toEqual(['image', 'point', 'point']);
    expect(out.nodes[0].media.url).toBe(leafUrl); expect(credits).toEqual([{ title: 'Leaf', url: 'https://commons.wikimedia.org/wiki/File:Leaf.png', credit: 'A · CC0' }]);
    expect(find).toHaveBeenCalledTimes(3);
  });
  it('searches Commons with a plain User-Agent and a short timeout, and caches the answer', async () => {
    const fetcher = vi.fn(async (_url: string, _init: any) => new Response(JSON.stringify({ query: { pages: [page('Chloroplast diagram.png', { mime: 'image/png' })] } })));
    vi.stubGlobal('fetch', fetcher);
    const m1 = await findImage('chloroplast diagram unique-test');
    const m2 = await findImage('chloroplast diagram unique-test');
    expect(m1?.title).toBe('Chloroplast diagram'); expect(m2).toEqual(m1); expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(url.startsWith('https://commons.wikimedia.org/w/api.php?')).toBe(true);
    expect(init.headers['user-agent']).toBe(USER_AGENT); expect(USER_AGENT).not.toMatch(/@|https?:/);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
  it('fetches a short Wikipedia summary for grounding and returns null when lookup fails', async () => {
    expect(topicQuery('What is photosynthesis?')).toBe('photosynthesis'); expect(topicQuery('How does a bank loan work?')).toBe('bank loan');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/search/page') ? new Response(JSON.stringify({ pages: [{ key: 'Loan', title: 'Loan', description: 'Money lent' }] })) : new Response(JSON.stringify({ type: 'standard', title: 'Loan', extract: 'In finance, a loan is the tender of money by one party to another with an agreement to pay it back.' }))));
    const s = await findSummary('How does a loan work for a unique test?');
    expect(s).toMatchObject({ title: 'Loan', url: 'https://en.wikipedia.org/wiki/Loan' }); expect(s.extract).toContain('tender of money');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await findSummary('Something else entirely unique')).toBeNull();
  });
});

describe('the learner, an agreed outline, and the plan step', () => {
  it('keeps only known learner values and a clean name', () => {
    expect(cleanLearner({ name: '  Tobi<script>\u0007 ', age: '10-13', school: 'jss', reads: 'little', extra: 1 })).toEqual({ name: 'Tobiscript', age: '10-13', school: 'jss', reads: 'little' });
    expect(cleanLearner({ age: 'old', school: 'college', reads: 'yes' })).toBeNull();
    expect(cleanLearner('nope')).toBeNull();
  });
  it('adds one plain learner block to the class and plan prompts, with the child and reading rules', () => {
    const kid = learnerBlock(cleanLearner({ name: 'Kemi', age: 'u10', reads: 'listen' }));
    expect(kid).toContain('THE LEARNER: under 10 years old, prefers to listen, not read. Their name is Kemi.');
    expect(kid).toContain('Say their name once at the start'); expect(kid).toContain('Do not mention their age or schooling');
    expect(kid).toContain("examples from a child's life"); expect(kid).toContain('fewer words on the board');
    const cls = exploreMessages({ topic: 'Rain', learner: { name: 'Kemi', age: 'u10' } }, { random: [0, 0, 0, 0, 0] });
    expect(cls.messages[0].content).toContain('THE LEARNER: under 10 years old'); expect(cls.messages[0].content).toContain('never the learner');
    expect(cls.person.name).not.toBe('Kemi');
    const plan = planMessages({ topic: 'Rain', learner: { age: '40+', school: 'done' } }).messages[0].content;
    expect(plan).toContain('THE LEARNER: over 40 years old, finished school.');
    expect(exploreMessages({ topic: 'Rain' }).messages[0].content).not.toContain('THE LEARNER:');
  });
  it('follows an agreed outline in order, with the learner\'s wishes', () => {
    expect(cleanOutline(['What is *rain*?', '<b>How</b> it falls', '', 1, 'a', 'b', 'c', 'd', 'e'])).toEqual(['What is rain?', 'bHow/b it falls', 'a', 'b', 'c', 'd']);
    const p = exploreMessages({ topic: 'Rain', outline: ['Water in the air', 'Rain on the farm', 'Your turn'], note: 'Use a farm example <now>' }, { random: [0, 0, 0, 0, 0] }).messages[0].content;
    expect(p).toContain('THE LEARNER AGREED TO THIS PLAN. Follow these scenes, in this order'); expect(p).toContain('1. Water in the air 2. Rain on the farm 3. Your turn');
    expect(p).toContain('THE LEARNER\'S WISHES for this class: "Use a farm example now"');
  });
  it('asks the planner for a short JSON outline and reads it safely', () => {
    const m = planMessages({ topic: 'How does rain form?', level: 'easy', look: 'visual', way: 'cause', note: 'shorter', previous: ['A', 'B'] });
    const sys = m.messages[0].content;
    for (const t of ['ONLY one JSON object', '"plan"', '"about"', '3 scenes', 'CAUSE AND EFFECT', 'pictures and diagrams', 'Your last outline was: 1. A 2. B', '"shorter"']) expect(sys).toContain(t);
    expect(parsePlan('Sure! {"plan":["Water in the *air*","How it falls","Your turn"],"about":"We will see how rain forms.","approach":"cause"} done')).toEqual({ plan: ['Water in the air', 'How it falls', 'Your turn'], about: 'We will see how rain forms.', approach: 'cause' });
    expect(parsePlan('{"plan":["only one"]}')).toBeNull(); expect(parsePlan('no json')).toBeNull();
    expect(parsePlan('{"plan":["a","b"],"approach":"dance"}')!.approach).toBeNull();
  });
  it('puts diagrams in the board list, the look rule and the variety pool', () => {
    const p = exploreMessages({ topic: 'x', look: 'visual' }, { random: [0, 0, 0, 0, 0] }).messages[0].content;
    for (const t of ['"diagram": ONE drawing of connected things', '"shape": "flow"', '"show"', 'draw ONE "diagram" for the scene and write the points under it']) expect(p).toContain(t);
    expect(Object.keys(VARIETY)).toContain('diagram');
  });
});

