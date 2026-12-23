// Synthetic pictures for the feed and the product gallery. Nothing here depicts a real product or place.
const uri = (svg: string) => 'data:image/svg+xml,' + encodeURIComponent(svg)
const range = (count: number) => Array.from({ length: count }, (_, index) => index)

/* Product shots on white, as they come from a studio. */

function product(body: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 400 300">
    <defs>
      <linearGradient id="steel"><stop stop-color="rgb(118,128,142)"/><stop offset=".22" stop-color="rgb(236,240,245)"/>
        <stop offset=".5" stop-color="rgb(182,191,203)"/><stop offset="1" stop-color="rgb(92,102,117)"/></linearGradient>
      <linearGradient id="dark"><stop stop-color="rgb(36,41,50)"/><stop offset=".3" stop-color="rgb(84,92,106)"/>
        <stop offset="1" stop-color="rgb(27,31,39)"/></linearGradient>
      <linearGradient id="shell" x2=".5" y2="1"><stop stop-color="rgb(250,251,253)"/><stop offset="1" stop-color="rgb(205,212,222)"/></linearGradient>
      <linearGradient id="screen" y2="1"><stop stop-color="rgb(17,34,52)"/><stop offset="1" stop-color="rgb(10,20,33)"/></linearGradient>
      <radialGradient id="floor"><stop stop-color="rgb(40,48,62)" stop-opacity=".3"/><stop offset="1" stop-color="rgb(40,48,62)" stop-opacity="0"/></radialGradient>
      <radialGradient id="ball" cx=".36" cy=".3"><stop stop-color="rgb(112,121,136)"/><stop offset="1" stop-color="rgb(30,35,44)"/></radialGradient>
    </defs>
    <rect width="400" height="300" fill="white"/>${body}</svg>`
}
const floor = (x: number, y: number, rx: number) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${rx / 9}" fill="url(#floor)"/>`
const bars = (x: number, base: number, step: number, color: string) => [9, 14, 22, 30, 26, 34, 24, 17, 12, 7]
  .map((height, index) => `<rect x="${x + index * step}" y="${base - height}" width="${step - 2}" height="${height}" fill="${color}"/>`).join('')
const socket = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="10" fill="url(#steel)"/><circle cx="${x}" cy="${y}" r="6" fill="rgb(30,35,44)"/><circle cx="${x}" cy="${y}" r="2" fill="rgb(222,190,110)"/>`

const pentagon = (x: number, y: number, r: number, turn: number) => range(5).map(index => {
  const angle = (index * 72 + turn) * Math.PI / 180
  return `${(x + r * Math.sin(angle)).toFixed(1)},${(y - r * Math.cos(angle)).toFixed(1)}`
}).join(' ')
const driver = (x: number, y: number, r: number) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r}" fill="rgb(22,26,33)"/>
  <circle cx="${x}" cy="${y}" r="${r * .72}" fill="url(#ball)"/><circle cx="${x}" cy="${y}" r="${r * .26}" fill="rgb(150,159,172)"/>`

export const productShots = {
  meter: product(`${floor(200, 280, 70)}
    <rect x="193" y="16" width="14" height="42" rx="3" fill="url(#steel)"/><rect x="191" y="12" width="18" height="14" rx="4" fill="url(#dark)"/>
    <path d="M186 58h28l10 26h-48z" fill="url(#dark)"/>
    <rect x="160" y="80" width="80" height="198" rx="15" fill="url(#dark)"/><rect x="167" y="87" width="66" height="184" rx="10" fill="rgb(52,59,71)"/>
    <rect x="172" y="94" width="56" height="76" rx="5" fill="url(#screen)"/>
    <text x="200" y="121" fill="rgb(142,232,203)" font-family="monospace" font-size="19" font-weight="700" text-anchor="middle">63.4</text>
    ${bars(176, 163, 5, 'rgb(86,190,214)')}
    ${[[182, 188], [200, 188], [218, 188], [182, 206], [218, 206], [182, 224], [200, 224], [218, 224]].map(([x, y]) =>
    `<rect x="${x! - 6}" y="${y! - 5}" width="12" height="10" rx="3" fill="rgb(92,101,117)"/>`).join('')}
    <circle cx="200" cy="206" r="8" fill="rgb(226,120,60)"/><path d="M185 250h30" stroke="rgb(92,101,117)" stroke-width="3" stroke-linecap="round"/>`),
  microphone: product(`${floor(200, 232, 150)}<g transform="rotate(-14 200 150)">
    <rect x="58" y="128" width="58" height="44" rx="6" fill="url(#dark)"/><g fill="none" stroke="rgb(226,231,238)" stroke-width="3">
    ${range(8).map(index => `<path d="M${64 + index * 6.6} 133v34"/>`).join('')}</g>
    <rect x="114" y="124" width="58" height="52" rx="3" fill="rgb(214,220,229)"/><path d="M114 137h58M114 163h58" stroke="rgb(150,159,172)" stroke-width="1.5"/>
    <path d="M172 126h150v48H172z" fill="rgb(168,177,190)"/><path d="M172 126h150v13H172z" fill="rgb(238,241,246)"/><path d="M172 160h150v14H172z" fill="rgb(116,126,140)"/>
    <path d="M322 131h24v38h-24z" fill="rgb(84,92,106)"/><path d="M190 146h52" stroke="rgb(84,92,106)" stroke-width="3"/></g>`),
  imager: product(`${floor(200, 268, 126)}
    <rect x="72" y="42" width="256" height="212" rx="26" fill="url(#dark)"/><rect x="82" y="52" width="236" height="192" rx="19" fill="rgb(46,53,65)"/>
    ${range(5).flatMap(arm => range(9).map(index => {
    const angle = arm * 1.2566 + index * .27
    const radius = 26 + index * 7.6
    return `<circle cx="${(200 + radius * Math.cos(angle) * 1.12).toFixed(1)}" cy="${(148 + radius * Math.sin(angle)).toFixed(1)}" r="2.6" fill="rgb(12,15,20)" stroke="rgb(128,138,153)"/>`
  })).join('')}
    <circle cx="200" cy="148" r="17" fill="url(#steel)"/><circle cx="200" cy="148" r="13" fill="rgb(14,22,36)"/><circle cx="200" cy="148" r="7" fill="rgb(38,82,120)"/><circle cx="196" cy="144" r="2.4" fill="white"/>
    <rect x="60" y="112" width="14" height="74" rx="6" fill="rgb(226,120,60)"/><rect x="326" y="112" width="14" height="74" rx="6" fill="rgb(226,120,60)"/>`),
  calibrator: product(`${floor(200, 250, 92)}
    <path d="M128 112v108c0 20 144 20 144 0V112z" fill="url(#dark)"/><ellipse cx="200" cy="112" rx="72" ry="24" fill="rgb(98,107,122)"/>
    <ellipse cx="200" cy="108" rx="46" ry="15" fill="url(#steel)"/><ellipse cx="200" cy="107" rx="27" ry="8.5" fill="rgb(18,22,29)"/>
    <rect x="164" y="152" width="72" height="34" rx="5" fill="url(#screen)"/>
    <text x="200" y="175" fill="rgb(142,232,203)" font-family="monospace" font-size="16" font-weight="700" text-anchor="middle">94.0 dB</text>
    <circle cx="200" cy="207" r="9" fill="rgb(226,120,60)"/>`),
  dosimeter: product(`${floor(200, 268, 74)}
    <circle cx="200" cy="52" r="24" fill="url(#ball)"/><path d="M191 70h18v24h-18z" fill="url(#steel)"/>
    <rect x="138" y="90" width="124" height="172" rx="30" fill="url(#shell)" stroke="rgb(176,185,198)"/>
    <rect x="156" y="112" width="88" height="62" rx="9" fill="url(#screen)"/>
    <text x="200" y="142" fill="white" font-family="monospace" font-size="21" font-weight="700" text-anchor="middle">78.2</text>
    <path d="M168 158h64" stroke="rgb(52,66,84)" stroke-width="5" stroke-linecap="round"/><path d="M168 158h37" stroke="rgb(98,205,160)" stroke-width="5" stroke-linecap="round"/>
    <circle cx="176" cy="212" r="13" fill="rgb(222,227,235)" stroke="rgb(176,185,198)"/><circle cx="224" cy="212" r="13" fill="rgb(226,120,60)"/>`),
  frontend: product(`${floor(200, 236, 170)}
    <path d="M44 104l36-34h272l-26 34z" fill="rgb(232,236,242)"/><path d="M326 104l26-34v96l-26 48z" fill="rgb(132,142,157)"/>
    <rect x="44" y="104" width="282" height="110" rx="5" fill="url(#shell)" stroke="rgb(170,180,193)"/>
    <rect x="44" y="104" width="20" height="110" fill="rgb(62,70,84)"/><rect x="306" y="104" width="20" height="110" fill="rgb(62,70,84)"/>
    ${range(8).map(index => socket(88 + index * 28, 136)).join('')}${range(8).map(index => socket(88 + index * 28, 172)).join('')}
    ${range(8).map(index => `<circle cx="${88 + index * 28}" cy="196" r="2.4" fill="rgb(${index < 6 ? '78,190,140' : '190,198,209'})"/>`).join('')}`),
  source: product(`${floor(200, 284, 84)}
    <path d="M196 198h8v44h-8z" fill="url(#steel)"/><path d="M200 236l-58 46M200 236l58 46M200 236v48" stroke="rgb(62,70,84)" stroke-width="6" stroke-linecap="round"/>
    <circle cx="200" cy="112" r="92" fill="url(#ball)"/>
    <g stroke="rgb(16,19,25)" stroke-width="2" fill="rgb(66,74,88)"><polygon points="${pentagon(200, 112, 48, 0)}"/>
    ${range(5).map(index => {
    const angle = (index * 72 + 36) * Math.PI / 180
    return `<polygon points="${pentagon(200 + 68 * Math.sin(angle), 112 - 68 * Math.cos(angle), 31, index * 72 + 36)}" fill="rgb(50,57,69)"/>`
  }).join('')}</g>${driver(200, 112, 32)}
    ${range(5).map(index => {
    const angle = (index * 72 + 36) * Math.PI / 180
    return driver(200 + 68 * Math.sin(angle), 112 - 68 * Math.cos(angle), 17)
  }).join('')}`),
  accelerometer: product(`${floor(190, 232, 110)}
    <path d="M262 162c60 6 44 74 110 64" fill="none" stroke="rgb(44,50,61)" stroke-width="9" stroke-linecap="round"/>
    <path d="M116 112l66-34 82 26-66 36z" fill="rgb(240,243,247)"/><path d="M116 112l82 28v90l-82-32z" fill="rgb(176,185,198)"/><path d="M198 140l66-36v88l-66 38z" fill="rgb(112,122,137)"/>
    <path d="M256 144h26v34h-26z" fill="url(#steel)"/><text x="136" y="172" fill="rgb(62,70,84)" font-family="monospace" font-size="18" font-weight="700" transform="skewY(19) translate(0 -48)">XYZ</text>
    <circle cx="188" cy="107" r="9" fill="rgb(150,159,172)"/><circle cx="188" cy="106" r="5" fill="rgb(62,70,84)"/>`),
} satisfies Record<string, string>
export type ProductShot = keyof typeof productShots

/* Covers fill their frame. */

function cover(sky: [string, string], body: string) {
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600" viewBox="0 0 480 300">
    <defs><linearGradient id="sky" x2=".3" y2="1"><stop stop-color="rgb(${sky[0]})"/><stop offset="1" stop-color="rgb(${sky[1]})"/></linearGradient>
      <radialGradient id="hot"><stop stop-color="rgb(255,84,56)" stop-opacity=".95"/><stop offset=".35" stop-color="rgb(255,190,60)" stop-opacity=".8"/>
        <stop offset=".68" stop-color="rgb(70,210,180)" stop-opacity=".5"/><stop offset="1" stop-color="rgb(60,120,240)" stop-opacity="0"/></radialGradient>
      <linearGradient id="pipe" y2="1"><stop stop-color="rgb(92,106,124)"/><stop offset=".3" stop-color="rgb(176,188,203)"/><stop offset="1" stop-color="rgb(48,58,72)"/></linearGradient>
      <radialGradient id="glow"><stop stop-color="rgb(255,236,200)" stop-opacity=".9"/><stop offset="1" stop-color="rgb(255,236,200)" stop-opacity="0"/></radialGradient></defs>
    <rect width="480" height="300" fill="url(#sky)"/>${body}</svg>`)
}

const heat = (value: number) => `hsl(${Math.round(235 - value * 215)} 82% ${Math.round(24 + value * 34)}%)`

export const covers = {
  leak: cover(['30,38,50', '16,21,29'], `
    ${range(7).map(index => `<path d="M${index * 80} 0v300" stroke="rgb(44,54,68)" stroke-width="14"/>`).join('')}
    <rect y="70" width="480" height="46" fill="url(#pipe)"/><rect y="168" width="480" height="62" fill="url(#pipe)"/>
    <rect x="286" y="54" width="30" height="78" rx="4" fill="url(#pipe)"/><rect x="120" y="150" width="34" height="98" rx="4" fill="url(#pipe)"/>
    <path d="M300 116h18v52h-18z" fill="rgb(120,133,150)"/><ellipse cx="306" cy="96" rx="92" ry="74" fill="url(#hot)"/><ellipse cx="134" cy="206" rx="46" ry="36" fill="url(#hot)" opacity=".55"/>
    <path d="M306 78v36M288 96h36" stroke="white" stroke-width="2"/><rect x="18" y="20" width="84" height="26" rx="6" fill="rgb(0,0,0)" fill-opacity=".62"/>
    <text x="60" y="38" fill="white" font-family="monospace" font-size="15" text-anchor="middle">42.8 dB</text>`),
  chamber: cover(['226,206,170', '140,116,84'], `
    ${range(8).flatMap(row => range(12).map(column => {
    const x = column * 40
    const y = row * 38
    return (row + column) % 2
      ? `<path d="M${x} ${y}h40v38h-40z" fill="rgb(112,92,66)"/><path d="M${x} ${y}h13v38h-13z" fill="rgb(206,184,146)"/><path d="M${x + 13} ${y}h13v38h-13z" fill="rgb(168,144,108)"/>`
      : `<path d="M${x} ${y}h40v38h-40z" fill="rgb(118,97,70)"/><path d="M${x} ${y}h40v12h-40z" fill="rgb(216,195,158)"/><path d="M${x} ${y + 12}h40v13h-40z" fill="rgb(174,150,114)"/>`
  })).join('')}
    <ellipse cx="240" cy="272" rx="150" ry="22" fill="rgb(30,24,17)" fill-opacity=".55"/><path d="M234 168h12v100h-12z" fill="rgb(40,44,52)"/>
    <circle cx="240" cy="140" r="42" fill="rgb(34,39,48)"/><circle cx="240" cy="140" r="29" fill="rgb(70,78,92)"/><circle cx="240" cy="140" r="10" fill="rgb(150,159,172)"/>
    <path d="M70 60q170-60 340 0" fill="none" stroke="rgb(40,44,52)" stroke-width="5"/>${range(7).map(index => `<circle cx="${84 + index * 52}" cy="${[56, 42, 34, 31, 34, 42, 56][index]}" r="6" fill="rgb(236,240,245)"/>`).join('')}`),
  spectrum: cover(['13,20,33', '9,13,22'], range(24).flatMap(row => range(40).map(column => {
    const ridge = Math.exp(-(((column - 9 - Math.sin(row / 4) * 2) / 2.2) ** 2)) + .75 * Math.exp(-(((column - 21) / 3.2) ** 2)) * (row > 8 ? 1 : .35)
      + .5 * Math.exp(-(((column - 31 + row / 6) / 1.8) ** 2))
    const noise = ((row * 37 + column * 71) % 17) / 95
    return `<rect x="${column * 12}" y="${row * 12.5}" width="12.4" height="13" fill="${heat(Math.min(1, ridge * .9 + noise))}"/>`
  })).join('')),
  station: cover(['46,66,112', '244,166,120'], `<circle cx="352" cy="206" r="96" fill="url(#glow)"/>
    ${[[0, 178, 54], [50, 146, 44], [98, 190, 60], [170, 160, 40], [218, 198, 56], [286, 170, 42], [336, 200, 60], [404, 152, 38], [440, 186, 48]].map(([x, y, w]) =>
    `<rect x="${x}" y="${y}" width="${w}" height="160" fill="rgb(32,40,66)"/>${range(9).map(index => (index * 7 + x!) % 3 ? `<rect x="${x! + 7 + index % 3 * 13}" y="${y! + 12 + Math.floor(index / 3) * 18}" width="6" height="8" fill="rgb(255,214,140)" fill-opacity=".75"/>` : '').join('')}`).join('')}
    <path d="M0 268h480v32H0z" fill="rgb(20,25,42)"/><path d="M146 40h7v240h-7z" fill="rgb(222,228,237)"/><rect x="124" y="150" width="52" height="62" rx="6" fill="rgb(236,240,245)"/><rect x="132" y="160" width="36" height="20" rx="3" fill="rgb(30,60,92)"/>
    <circle cx="149.500" cy="34" r="15" fill="rgb(26,30,39)"/><path d="M112 98l74-14v22l-74 14z" fill="rgb(40,78,132)"/>`),
  workshop: cover(['222,230,239', '156,172,190'], `<path d="M0 214h480v86H0z" fill="rgb(112,126,144)"/><path d="M0 226h480v30H0z" fill="rgb(48,57,71)"/>
    ${range(9).map(index => `<circle cx="${28 + index * 54}" cy="241" r="9" fill="rgb(150,161,176)"/>`).join('')}
    ${range(4).map(index => `<rect x="${32 + index * 122}" y="176" width="62" height="50" rx="7" fill="rgb(${['64,112,176', '236,240,245', '64,112,176', '236,240,245'][index]})" stroke="rgb(48,57,71)" stroke-width="2"/><circle cx="${63 + index * 122}" cy="201" r="13" fill="rgb(38,46,59)"/>`).join('')}
    <path d="M236 0h16v86h-16z" fill="rgb(92,104,121)"/><path d="M206 84h76l-10 34h-56z" fill="rgb(226,120,60)"/><path d="M216 118l-40 58h136l-40-58z" fill="rgb(255,230,160)" fill-opacity=".45"/>
    <path d="M0 42h480" stroke="rgb(186,198,212)" stroke-width="10"/><path d="M60 0v42M420 0v42" stroke="rgb(186,198,212)" stroke-width="8"/>`),
} satisfies Record<string, string>

/* Marks. The wide one shows how the avatar keeps a banner in full. */

const mark = (width: number, body: string) => uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="128" viewBox="0 0 ${width} 128">${body}</svg>`)
export const marks = {
  wave: mark(128, `<rect width="128" height="128" fill="rgb(20,78,120)"/><path d="M20 64q11-40 22 0t22 0 22 0 22 0" fill="none" stroke="white" stroke-width="9" stroke-linecap="round"/>`),
  ring: mark(128, `<rect width="128" height="128" fill="rgb(24,28,36)"/><circle cx="64" cy="64" r="34" fill="none" stroke="rgb(255,146,72)" stroke-width="12"/><circle cx="64" cy="64" r="10" fill="white"/>`),
  peak: mark(128, `<rect width="128" height="128" fill="rgb(222,240,233)"/><path d="M18 98l30-56 20 32 14-22 28 46z" fill="rgb(24,112,86)"/>`),
  banner: mark(340, `<path d="M14 100V28l38 48 38-48v72" fill="none" stroke="rgb(150,36,60)" stroke-width="17"/><path d="M124 40h196M124 64h150M124 88h176" stroke="rgb(58,64,76)" stroke-width="13"/>`),
}

/** An address that never yields a picture. */
export const brokenImage = 'data:image/png;base64,AAAA'

/** Stands in for an endpoint that checks access and answers with the file. */
export function controlledImage(key: string, alt: string, svg: string | null) {
  return { key, alt, resolve: (signal: AbortSignal) => new Promise<Blob>((resolve, reject) => {
    const timer = setTimeout(() => svg === null ? reject(new Error('示例图片读取失败'))
      : resolve(new Blob([svg], { type: 'image/svg+xml' })), 240)
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
  }) }
}
