// Demo content for the screenshots of the website: a small team that opens a café.
// Used by scripts/site-screenshots.mjs only.
import sharp from 'sharp';

const INK = '#2b2540';
const VIOLET = '#4f3cd9';
const LILAC = '#ece9ff';
const SAND = '#f3e6d3';
const CLAY = '#c8744f';
const SAGE = '#8fa58a';

const svg = (width, height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`;

const table = (x, y, seats = 4) => {
  const around = [
    [-34, 0],
    [34, 0],
    [0, -34],
    [0, 34],
  ].slice(0, seats);
  return (
    around
      .map(([dx, dy]) => `<circle cx="${x + dx}" cy="${y + dy}" r="11" fill="${SAGE}"/>`)
      .join('') +
    `<circle cx="${x}" cy="${y}" r="22" fill="${SAND}" stroke="${INK}" stroke-width="3"/>`
  );
};

const floorPlan = svg(
  960,
  640,
  `<rect width="960" height="640" fill="#fbf9f5"/>
   <g stroke="#e8e2d8" stroke-width="1">
     ${Array.from({ length: 24 }, (_, i) => `<path d="M${i * 40} 0V640"/>`).join('')}
     ${Array.from({ length: 16 }, (_, i) => `<path d="M0 ${i * 40}H960"/>`).join('')}
   </g>
   <g transform="translate(0 60)">
   <path d="M440 460H70V60H890V460H560" fill="none" stroke="${INK}" stroke-width="12" stroke-linejoin="round"/>
   <path d="M440 460a120 120 0 0 1 120-120V460" fill="${LILAC}" stroke="${VIOLET}" stroke-width="3"/>
   <path d="M640 60V190M640 260V300H890" fill="none" stroke="${INK}" stroke-width="8"/>
   <rect x="665" y="85" width="200" height="44" rx="4" fill="#dcd7ee" stroke="${INK}" stroke-width="3"/>
   <circle cx="700" cy="107" r="12" fill="#fff" stroke="${INK}" stroke-width="3"/>
   <circle cx="740" cy="107" r="12" fill="#fff" stroke="${INK}" stroke-width="3"/>
   <rect x="815" y="160" width="50" height="115" rx="4" fill="#dcd7ee" stroke="${INK}" stroke-width="3"/>
   <path d="M330 100H600V150H380V250H330Z" fill="${CLAY}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
   <rect x="440" y="108" width="70" height="32" rx="4" fill="#fff" stroke="${INK}" stroke-width="3"/>
   ${table(150, 140)}${table(150, 265)}${table(150, 385)}${table(280, 385)}${table(700, 385)}${table(820, 385)}
   ${[300, 400].map((x) => `<circle cx="${x - 15}" cy="${x === 300 ? 175 : 280}" r="10" fill="${SAGE}"/>`).join('')}
   </g>`,
);

const cup = (x, y, size, color, back) => `
  <g transform="translate(${x} ${y}) scale(${size})">
    <path d="M-40-20H40V10a40 40 0 0 1-80 0Z" fill="${color}"/>
    <path d="M40-10h10a16 16 0 0 1 0 32H34" fill="none" stroke="${color}" stroke-width="9"/>
    <path d="M-16-36q-8-12 0-24t0-24M12-36q-8-12 0-24t0-24" fill="none" stroke="${back}" stroke-width="7" stroke-linecap="round"/>
  </g>`;

const logoSheet = svg(
  840,
  560,
  `<rect width="420" height="560" fill="${SAND}"/>
   <rect x="420" width="420" height="280" fill="${CLAY}"/>
   <rect x="420" y="280" width="210" height="280" fill="${INK}"/>
   <rect x="630" y="280" width="210" height="280" fill="${SAGE}"/>
   <circle cx="210" cy="280" r="150" fill="${INK}"/>
   ${cup(204, 305, 1.7, SAND, CLAY)}
   ${cup(624, 170, 1.15, SAND, SAND)}
   ${cup(519, 440, 0.9, CLAY, SAND)}
   ${cup(729, 440, 0.9, INK, INK)}`,
);

const espressoMachine = svg(
  960,
  500,
  `<rect width="960" height="500" fill="${LILAC}"/>
   <rect y="400" width="960" height="100" fill="#d5cdfa"/>
   <rect x="270" y="110" width="420" height="90" rx="18" fill="${VIOLET}"/>
   <rect x="300" y="190" width="360" height="130" fill="#3b2cb0"/>
   <rect x="270" y="310" width="420" height="92" rx="14" fill="${VIOLET}"/>
   <rect x="300" y="82" width="360" height="30" rx="8" fill="#a699ff"/>
   ${[340, 400, 460].map((x) => `<path d="M${x} 82v-26h34v26z" fill="#fff"/>`).join('')}
   ${[380, 580].map((x) => `<rect x="${x - 38}" y="200" width="76" height="26" rx="6" fill="#d9d4f7"/><rect x="${x - 7}" y="226" width="14" height="16" fill="#d9d4f7"/><rect x="${x - 96}" y="206" width="62" height="13" rx="6" fill="${INK}"/><path d="M${x - 26} 268h52v18a26 26 0 0 1-52 0z" fill="#fff"/>`).join('')}
   <circle cx="480" cy="155" r="25" fill="#fff"/><path d="M480 155l12-12" stroke="${CLAY}" stroke-width="6" stroke-linecap="round"/>
   <circle cx="625" cy="155" r="11" fill="#a699ff"/><circle cx="335" cy="155" r="11" fill="#a699ff"/>
   <rect x="305" y="334" width="350" height="10" rx="5" fill="#3b2cb0"/>`,
);

const chairs = svg(
  960,
  500,
  `<rect width="960" height="500" fill="${SAND}"/><rect y="410" width="960" height="90" fill="#e3d0b4"/>
   ${[
     [250, CLAY],
     [480, SAGE],
     [710, INK],
   ]
     .map(
       ([x, color]) =>
         `<g fill="none" stroke="${color}" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"><path d="M${x - 62} 120L${x - 50} 270M${x + 62} 120L${x + 50} 270M${x - 50} 280L${x - 68} 425M${x + 50} 280L${x + 68} 425"/><path d="M${x - 62} 120Q${x} 92 ${x + 62} 120L${x + 58} 176Q${x} 150 ${x - 58} 176Z" fill="${color}"/><path d="M${x - 62} 275H${x + 62}" stroke-width="26"/></g>`,
     )
     .join('')}`,
);

const scene = (wall, floor, body) =>
  svg(
    960,
    500,
    `<rect width="960" height="500" fill="${wall}"/><rect y="390" width="960" height="110" fill="${floor}"/>${body}`,
  );

const coffeeBags = scene(
  CLAY,
  '#a95c3a',
  [
    [330, INK, SAND],
    [500, SAND, CLAY],
    [670, SAGE, INK],
  ]
    .map(
      ([x, bag, bean]) =>
        `<path d="M${x - 62} 150H${x + 62}L${x + 74} 430H${x - 74}Z" fill="${bag}"/><rect x="${x - 66}" y="122" width="132" height="34" rx="6" fill="${bag}"/><path d="M${x - 62} 158H${x + 62}" stroke="${bean}" stroke-width="5"/><g transform="rotate(28 ${x} 295)"><ellipse cx="${x}" cy="295" rx="30" ry="42" fill="${bean}"/><path d="M${x} 255q16 20 0 40t0 40" fill="none" stroke="${bag}" stroke-width="6"/></g>`,
    )
    .join(''),
);

const bread = scene(
  SAND,
  '#b98d5f',
  `<ellipse cx="400" cy="330" rx="200" ry="105" fill="#b5713c"/><rect x="200" y="330" width="400" height="80" rx="36" fill="#b5713c"/>
   <g stroke="${SAND}" stroke-width="13" stroke-linecap="round"><path d="M300 300l40-46M380 290l40-50M460 300l40-46"/></g>
   <g transform="rotate(-14 690 350)"><rect x="560" y="322" width="270" height="58" rx="29" fill="${CLAY}"/><path d="M610 362l22-28M670 362l22-28M730 362l22-28" stroke="${SAND}" stroke-width="9" stroke-linecap="round"/></g>`,
);

const milk = scene(
  '#cfe0ea',
  '#a9c4d3',
  `<path d="M350 90h80v70l34 62v208H316V222l34-62z" fill="#fff"/><rect x="342" y="66" width="96" height="34" rx="8" fill="${VIOLET}"/><rect x="316" y="276" width="148" height="86" fill="${LILAC}"/><path d="M390 292q30 36 0 54q-30-18 0-54" fill="${VIOLET}"/>
   <path d="M536 236h130l-14 194H550z" fill="#fff"/><path d="M664 270h22q34 40-12 92" fill="none" stroke="#fff" stroke-width="15"/><path d="M536 236l-26-22h40z" fill="#fff"/>`,
);

const tableware = scene(
  SAGE,
  '#748b6f',
  `${[0, 1, 2, 3].map((i) => `<rect x="${250 - i * 4}" y="${404 - i * 22}" width="${240 + i * 8}" height="18" rx="9" fill="${[SAND, '#fff', CLAY, SAND][i]}"/>`).join('')}
   ${[0, 1, 2].map((i) => `<g transform="translate(640 ${370 - i * 82})"><path d="M-56-38H56L46 44H-46Z" fill="${[INK, SAND, CLAY][i]}"/><path d="M52-20q40 4 32 26t-38 14" fill="none" stroke="${[INK, SAND, CLAY][i]}" stroke-width="11"/></g>`).join('')}
   <path d="M312 338h120l-16 -62h-88z" fill="${INK}"/>`,
);

const lamps = scene(
  INK,
  '#1e192e',
  [
    [290, 190, SAND],
    [480, 250, CLAY],
    [670, 160, '#a699ff'],
  ]
    .map(
      ([x, y, color]) =>
        `<path d="M${x - 70} ${y + 70}L${x - 190} 500H${x + 190}L${x + 70} ${y + 70}Z" fill="${SAND}" opacity="0.1"/><path d="M${x} 0V${y}" stroke="${color}" stroke-width="5"/><path d="M${x - 74} ${y + 70}a74 74 0 0 1 148 0z" fill="${color}"/><circle cx="${x}" cy="${y + 76}" r="17" fill="#ffe9a8"/>`,
    )
    .join(''),
);

const flowers = scene(
  LILAC,
  '#cfc6f6',
  `<g fill="none" stroke="#5f7a5a" stroke-width="9" stroke-linecap="round"><path d="M480 320Q470 220 390 160M480 320Q482 200 486 110M480 320Q500 230 580 170M480 320Q440 260 330 250M480 320Q530 270 640 262"/></g>
   ${[
     [390, 150, CLAY],
     [486, 104, VIOLET],
     [580, 160, '#e7a93c'],
     [328, 246, '#e7a93c'],
     [644, 258, CLAY],
   ]
     .map(
       ([x, y, color]) =>
         `<g transform="translate(${x} ${y})">${[0, 60, 120, 180, 240, 300].map((a) => `<ellipse cx="0" cy="-25" rx="14" ry="24" transform="rotate(${a})" fill="${color}"/>`).join('')}<circle r="13" fill="${SAND}"/></g>`,
     )
     .join('')}
   <path d="M410 300h140l-22 142h-96z" fill="${INK}"/>`,
);

const IMAGES = {
  floorPlan,
  logoSheet,
  espressoMachine,
  chairs,
  coffeeBags,
  bread,
  milk,
  tableware,
  lamps,
  flowers,
};
export const PASSWORD = 'demo-password-for-screenshots';
export const USERNAME = 'Alex';

/** Fills an empty server through its API. `language` decides about all texts. */
export async function seedDemo(origin, language) {
  const l = (en, de) => (language === 'de' ? de : en);

  const call = async (cookie, method, url, body) => {
    const isForm = body instanceof FormData;
    const res = await fetch(`${origin}${url}`, {
      method,
      headers: {
        Origin: origin,
        ...(cookie && { Cookie: cookie }),
        ...(body && !isForm && { 'Content-Type': 'application/json' }),
      },
      body: isForm ? body : body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${url}: HTTP ${res.status} ${await res.text()}`);
    return { data: await res.json(), cookie: res.headers.getSetCookie()[0]?.split(';')[0] };
  };

  const { cookie: alex } = await call(null, 'POST', '/api/auth/login', {
    username: USERNAME,
    password: PASSWORD,
  });
  const api = async (method, url, body) => (await call(alex, method, url, body)).data;

  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv');

  const cookies = { Alex: alex };
  for (const name of ['Maya', 'Jonas']) {
    const invite = await api('POST', '/api/admin/invites', {});
    const joined = await call(null, 'POST', '/api/auth/invite', {
      token: invite.path.split('/').at(-1),
      username: name.toLowerCase(),
      displayName: name,
      password: PASSWORD,
    });
    cookies[name] = joined.cookie;
  }
  const { people } = await api('GET', '/api/users');
  const idOf = Object.fromEntries(people.map((person) => [person.displayName, person.id]));
  const { people: others } = (await call(cookies.Maya, 'GET', '/api/users')).data;
  idOf.Alex = others.find((person) => person.username === USERNAME).id;

  const images = {};
  for (const [name, source] of Object.entries(IMAGES)) {
    const form = new FormData();
    const png = await sharp(Buffer.from(source)).png().toBuffer();
    form.append('file', new File([png], `${name}.png`, { type: 'image/png' }));
    images[name] = (await api('POST', '/api/uploads', form)).url;
  }

  const labels = {};
  for (const [key, name, color] of [
    ['design', l('Design', 'Gestaltung'), 'purple'],
    ['permit', l('Permit', 'Genehmigung'), 'red'],
    ['money', l('Budget', 'Budget'), 'green'],
    ['event', l('Event', 'Veranstaltung'), 'orange'],
  ]) {
    labels[key] = (await api('POST', '/api/labels', { name, color })).id;
  }

  const add = async (columnId, type, title, description = '', options = {}) => {
    const { create, labels: names, people: assigned, ...changes } = options;
    const entry = await api('POST', `/api/columns/${columnId}/entries`, {
      type,
      title,
      description,
      ...create,
    });
    if (names) changes.labelIds = names.map((name) => labels[name]);
    if (assigned) changes.assigneeIds = assigned.map((name) => idOf[name]);
    if (Object.keys(changes).length) await api('PATCH', `/api/entries/${entry.id}`, changes);
    return entry.id;
  };

  /** Makes sure that a board has exactly these columns, and returns their IDs. */
  const setColumns = async (boardId, titles) => {
    const { columns } = await api('GET', `/api/boards/${boardId}`);
    const ids = [];
    for (const [index, title] of titles.entries()) {
      if (columns[index]) {
        await api('PATCH', `/api/columns/${columns[index].id}`, { title, marksDone: false });
        ids.push(columns[index].id);
      } else {
        ids.push((await api('POST', `/api/boards/${boardId}/columns`, { title })).id);
      }
    }
    // The unused columns of Home
    for (const column of columns.slice(titles.length)) {
      await api('DELETE', `/api/columns/${column.id}`);
    }
    return ids;
  };

  const [inbox, projects, reference] = await setColumns('root', [
    l('Inbox', 'Eingang'),
    l('Projects', 'Projekte'),
    l('Reference', 'Wissen'),
  ]);
  await add(inbox, 'card', l('Renew library card', 'Bibliotheksausweis verlängern'), '', {
    dueDate: day(5),
  });
  const cafe = await add(
    projects,
    'board',
    l('Café opening', 'Café-Eröffnung'),
    l(
      'Everything we need to do before the doors open in spring.',
      'Alles, was zu tun ist, bevor wir im Frühling öffnen.',
    ),
  );
  const garden = await add(projects, 'board', l('Garden', 'Garten'));
  const recipes = await add(reference, 'collection', l('Recipes', 'Rezepte'));

  for (const name of ['Maya', 'Jonas']) {
    await api('PUT', `/api/boards/${cafe}/members/${idOf[name]}`, { role: 'editor' });
  }

  const [ideas, planning, progress, done] = await setColumns(cafe, [
    l('Ideas', 'Ideen'),
    l('Planning', 'Planung'),
    l('In progress', 'In Arbeit'),
    l('Done', 'Erledigt'),
  ]);
  await api('PATCH', `/api/columns/${done}`, { marksDone: true });
  await api('PATCH', `/api/entries/${cafe}`, { isFavorite: true });
  await api('PUT', `/api/boards/${cafe}/voting`, { enabled: true, limit: 5, stackable: true });

  const logo = await add(
    ideas,
    'card',
    l('Logo and colors', 'Logo und Farben'),
    `![Logo](${images.logoSheet})\n\n${l(
      'Four directions for the sign, the cups, and the menu.',
      'Vier Entwürfe für Schild, Tassen und Karte.',
    )}`,
    { labels: ['design'], people: ['Maya'] },
  );
  const music = await add(
    ideas,
    'card',
    l('Live music on Fridays', 'Livemusik am Freitag'),
    l('Start with one evening a month.', 'Erst einmal ein Abend im Monat.'),
    { labels: ['event'] },
  );
  const books = await add(
    ideas,
    'card',
    l('Book swap shelf', 'Regal zum Büchertauschen'),
    l('Take one, leave one.', 'Eins mitnehmen, eins dalassen.'),
  );

  const renovation = await add(
    planning,
    'board',
    l('Renovation', 'Umbau'),
    l('Trades, deliveries, and inspections.', 'Gewerke, Lieferungen und Abnahmen.'),
    { people: ['Jonas'] },
  );
  const party = await add(
    planning,
    'card',
    l('Opening party', 'Eröffnungsfeier'),
    l(
      `We open on a Saturday at **3 pm**. Coffee is free for the first hour, and the jazz trio plays from four.\n\n## To do\n\n- [x] Agree on a date\n- [x] Ask the neighbors\n- [x] Book the jazz trio\n- [ ] Print invitations\n- [ ] Order cakes for 60 people\n\n| Item | Budget |\n| --- | --- |\n| Music | €350 |\n| Cakes | €180 |\n| Flowers | €60 |`,
      `Wir öffnen an einem Samstag um **15 Uhr**. In der ersten Stunde ist der Kaffee umsonst, ab vier spielt das Jazztrio.\n\n## Zu tun\n\n- [x] Termin festlegen\n- [x] Nachbarschaft fragen\n- [x] Jazztrio buchen\n- [ ] Einladungen drucken\n- [ ] Kuchen für 60 Gäste bestellen\n\n| Posten | Budget |\n| --- | --- |\n| Musik | 350 € |\n| Kuchen | 180 € |\n| Blumen | 60 € |`,
    ),
    { labels: ['event', 'money'], dueDate: day(9), people: ['Alex', 'Maya'] },
  );
  const suppliers = await add(
    planning,
    'collection',
    l('Suppliers', 'Lieferanten'),
    l('Who delivers what, and at what price.', 'Wer was liefert und zu welchem Preis.'),
  );

  const plan = await add(
    progress,
    'card',
    l('Floor plan', 'Grundriss'),
    `![${l('Floor plan', 'Grundriss')}](${images.floorPlan})\n\n${l(
      '28 seats, with the counter facing the door.',
      '28 Plätze, die Theke zeigt zur Tür.',
    )}`,
    { labels: ['permit'], dueDate: day(2), people: ['Alex', 'Jonas'] },
  );
  const menu = await add(
    progress,
    'board',
    l('Menu', 'Speisekarte'),
    l('Drinks, cakes, and a small lunch.', 'Getränke, Kuchen und ein kleiner Mittagstisch.'),
  );
  await add(
    progress,
    'card',
    l('Food safety course', 'Hygieneschulung'),
    l('Needed for everyone behind the counter.', 'Brauchen alle, die hinter der Theke stehen.'),
    { dueDate: day(0), people: ['Alex'] },
  );

  await add(
    done,
    'link',
    l('Espresso machines compared', 'Espressomaschinen im Vergleich'),
    l('Two groups are enough for us.', 'Zwei Brühgruppen reichen uns.'),
    {
      create: {
        url: 'https://example.com/espresso-machines',
        siteName: 'example.com',
        previewImage: images.espressoMachine,
      },
    },
  );
  await add(
    done,
    'card',
    l('Sign the lease', 'Mietvertrag unterschreiben'),
    l('Ten years, with an option for five more.', 'Zehn Jahre, mit Option auf fünf weitere.'),
    { labels: ['money'] },
  );

  // Nested boards
  const [todo, underway, finished] = await setColumns(renovation, [
    l('To do', 'Offen'),
    l('Underway', 'Läuft'),
    l('Done', 'Erledigt'),
  ]);
  await api('PATCH', `/api/columns/${finished}`, { marksDone: true });
  const kitchen = await add(
    todo,
    'board',
    l('Kitchen', 'Küche'),
    l('Sink, oven, and ventilation.', 'Spüle, Ofen und Lüftung.'),
  );
  await add(todo, 'card', l('Paint the walls', 'Wände streichen'), '', { labels: ['design'] });
  await add(underway, 'card', l('New front door', 'Neue Eingangstür'), '', {
    dueDate: day(-1),
    labels: ['permit'],
    people: ['Alex', 'Jonas'],
  });
  await add(underway, 'link', l('Stackable chairs', 'Stapelbare Stühle'), '', {
    create: {
      url: 'https://example.com/chairs',
      siteName: 'example.com',
      previewImage: images.chairs,
    },
  });
  await add(finished, 'card', l('Remove old flooring', 'Alten Boden entfernen'));
  await add(finished, 'card', l('Repair the window', 'Fenster reparieren'));

  const [kitchenTodo, kitchenDone] = await setColumns(kitchen, [
    l('To do', 'Offen'),
    l('Done', 'Erledigt'),
  ]);
  const electrics = await add(kitchenTodo, 'board', l('Electrics', 'Elektrik'));
  const [circuits] = await setColumns(electrics, [l('Circuits', 'Stromkreise')]);
  await add(circuits, 'card', l('Oven on its own fuse', 'Eigene Sicherung für den Ofen'), '', {
    dueDate: day(20),
    people: ['Alex'],
  });
  await add(kitchenDone, 'card', l('Measure the room', 'Raum ausmessen'));

  const [drinks, food] = await setColumns(menu, [l('Drinks', 'Getränke'), l('Food', 'Essen')]);
  for (const title of l(
    ['Flat white', 'Iced mint tea', 'Hot chocolate'],
    ['Flat White', 'Minztee mit Eis', 'Heiße Schokolade'],
  )) {
    await add(drinks, 'card', title);
  }
  await add(food, 'card', l('Plum cake', 'Zwetschgenkuchen'));
  const shelf = await api('GET', `/api/boards/${suppliers}`);
  for (const [image, host, title, description, options] of [
    [
      'coffeeBags',
      'hillstreet.example',
      l('Hill Street Roasters', 'Rösterei am Hang'),
      l('Small batches, delivered every Tuesday.', 'Kleine Mengen, Lieferung jeden Dienstag.'),
      { isFavorite: true },
    ],
    [
      'bread',
      'cornerbakery.example',
      l('Corner Bakery', 'Bäckerei an der Ecke'),
      l('Sourdough and rolls from six in the morning.', 'Sauerteigbrot und Brötchen ab sechs Uhr.'),
      {},
    ],
    [
      'milk',
      'northdairy.example',
      l('North Dairy', 'Molkerei Nord'),
      l('Milk and oat drink in returnable bottles.', 'Milch und Haferdrink in Pfandflaschen.'),
      {},
    ],
    [
      'tableware',
      'clayandco.example',
      l('Cups and plates', 'Tassen und Teller'),
      l('Handmade, and replacements are easy to get.', 'Handgemacht und einzeln nachzukaufen.'),
      { labels: ['design'] },
    ],
    [
      'lamps',
      'secondlight.example',
      l('Restored lamps', 'Restaurierte Lampen'),
      l('Three of them would fit above the counter.', 'Drei davon würden über die Theke passen.'),
      { labels: ['design', 'money'] },
    ],
    [
      'flowers',
      'fieldflowers.example',
      l('Flowers for the tables', 'Blumen für die Tische'),
      l('A weekly subscription from a local farm.', 'Jede Woche frisch von einem Hof in der Nähe.'),
      {},
    ],
  ]) {
    await add(shelf.columns[0].id, 'link', title, description, {
      ...options,
      create: { url: `https://${host}/`, siteName: host, previewImage: images[image] },
    });
  }
  const [beds] = await setColumns(garden, [l('Beds', 'Beete'), l('Seeds', 'Saatgut')]);
  await add(beds, 'card', l('Order tomato seeds', 'Tomatensamen bestellen'), '', {
    dueDate: day(6),
  });
  const cookbook = await api('GET', `/api/boards/${recipes}`);
  await add(cookbook.columns[0].id, 'card', l('Cinnamon rolls', 'Zimtschnecken'));

  // Comments and votes
  for (const [author, body] of [
    [
      'Maya',
      l('I can draw the invitations this weekend.', 'Die Einladungen zeichne ich am Wochenende.'),
    ],
    ['Jonas', l('The trio brings its own speakers.', 'Das Trio bringt eigene Lautsprecher mit.')],
  ]) {
    await call(cookies[author], 'POST', `/api/entries/${party}/comments`, { body });
  }
  await call(cookies.Jonas, 'POST', `/api/entries/${plan}/comments`, {
    body: l('The door has to open outwards.', 'Die Tür muss nach außen aufgehen.'),
  });
  for (const [entry, votes] of [
    [logo, { Alex: 1, Maya: 2, Jonas: 1 }],
    [music, { Alex: 2, Maya: 2, Jonas: 3 }],
    [books, { Jonas: 1, Maya: 1 }],
  ]) {
    for (const [name, count] of Object.entries(votes)) {
      await call(cookies[name], 'PUT', `/api/entries/${entry}/votes`, { count });
    }
  }

  await api('DELETE', '/api/trash');

  const { path: publicPath } = await api('PUT', `/api/boards/${cafe}/public-link`, {
    allowVotes: true,
  });
  await api('PATCH', '/api/settings', { language, fontSize: 'medium' });

  return {
    cookie: alex,
    cafe,
    renovation,
    suppliers,
    publicPath,
    party: l('Opening party', 'Eröffnungsfeier'),
    kitchen: l('Kitchen', 'Küche'),
  };
}
