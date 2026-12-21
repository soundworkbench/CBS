// Synthetic catalog artwork. All gradients, optics and traces live in the image itself.
function instrument(body: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 192">
    <defs>
      <linearGradient id="metal" x2="0" y2="1">
        <stop stop-color="rgb(167,181,196)"/><stop offset=".24" stop-color="white"/>
        <stop offset=".56" stop-color="rgb(208,219,229)"/><stop offset="1" stop-color="rgb(115,131,152)"/>
      </linearGradient>
      <linearGradient id="panel" x2=".3" y2="1">
        <stop stop-color="rgb(247,250,254)"/><stop offset="1" stop-color="rgb(206,217,230)"/>
      </linearGradient>
      <radialGradient id="shade"><stop stop-color="rgb(36,48,66)" stop-opacity=".26"/>
        <stop offset="1" stop-color="rgb(36,48,66)" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="320" height="192" fill="white"/>
    <ellipse cx="160" cy="157" rx="116" ry="12" fill="url(#shade)"/>
    <g fill="url(#panel)" stroke="rgb(94,110,131)" stroke-linejoin="round">${body}</g>
  </svg>`
  return 'data:image/svg+xml,' + encodeURIComponent(svg)
}

const dial = `<circle r="15" fill="url(#metal)"/><circle r="11" fill="url(#panel)"/>
  <path d="M0 -5v-5" stroke-width="2"/>`
const lens = `<circle r="23" fill="url(#metal)"/><circle r="19" fill="midnightblue"/>
  <circle r="13" fill="teal"/><circle r="9" fill="rgb(21,36,60)"/><circle cx="-5" cy="-6" r="3" fill="white"/>`

function analyzer(trace: string, accent: string, ports: number) {
  return instrument(`
    <path d="M70 143h24v14H70zm138 0h24v14h-24z" fill="slategray"/>
    <path d="M53 65l30-21h178l-25 21" fill="url(#panel)"/>
    <path d="M235 64l26-20v83l-26 22" fill="lightslategray"/>
    <rect x="52" y="62" width="185" height="88" rx="6"/>
    <rect x="62" y="72" width="106" height="56" rx="4" fill="rgb(23,39,59)"/>
    <path d="M65 86h100M65 100h100M65 114h100M90 75v50M115 75v50M140 75v50" opacity=".55"/>
    <path d="${trace}" stroke="${accent}" stroke-width="2" fill="none"/>
    <g transform="translate(204 92)">${dial}</g>
    <path d="M180 116h12m5 0h12m5 0h12M180 125h12m5 0h12m5 0h12" stroke-width="5"/>
    <circle cx="72" cy="139" r="4" fill="teal"/>
    ${Array.from({ length: ports }, (_, i) => `<circle cx="${220 - i * 17}" cy="139" r="5" fill="midnightblue" stroke-width="2"/>`).join('')}`)
}

function probe(optical: boolean) {
  return instrument(`<g transform="translate(160 99) rotate(-22)">
    <path d="M-104 -9h60V9h-60z" fill="url(#metal)"/>
    <path d="M-62 -19h45v38h-45zM-20 -26h86v52h-86z" fill="url(#metal)"/>
    <path d="M-14 -26H6v52h-20z" fill="midnightblue"/>
    <path d="M-57 -16v32m6-32v32m6-32v32m6-32v32m6-32v32" stroke-width="2"/>
    <g transform="translate(66 0) scale(.54 1.12)">${optical ? lens : dial}</g>
    ${optical ? '' : '<path d="M66 -5h41V5H66z" fill="url(#metal)"/>'}
  </g>`)
}

export const thumbnails: Record<string, string> = {
  'RD-101': instrument(`<path d="M68 81l79-36 105 16-78 38z"/>
    <path d="M174 99l78-38v57l-78 37z" fill="slategray"/>
    <path d="M68 81l106 18v56L68 137z" fill="rgb(47,61,84)"/>
    <g transform="translate(104 115) skewY(9)">${lens}</g>
    <circle cx="146" cy="121" r="10" fill="black"/><circle cx="144" cy="119" r="4" fill="tomato"/>
    <path d="M187 105v30m9-34v30m9-34v30m9-34v30m9-34v30" stroke="rgb(46,58,82)" stroke-width="4"/>`),
  'RD-102': instrument(`<path d="M137 95v61h15V95zm31 0v61h15V95z" fill="url(#metal)"/>
    <rect x="110" y="110" width="100" height="28" rx="6" fill="url(#metal)"/>
    <circle cx="166" cy="80" r="43" fill="midnightblue"/><circle cx="156" cy="80" r="42"/>
    <circle cx="156" cy="80" r="34" fill="white"/><path d="M132 84a25 25 0 0 1 48 0" fill="none" stroke="teal" stroke-width="4"/>
    <path d="M156 87l13-22" stroke="tomato" stroke-width="3"/><circle cx="156" cy="87" r="4" fill="slategray"/>`),
  'RD-103': analyzer('M67 101h14l5-15 6 30 5-36 5 29 6-9h10l6-11 5 24 7-30 6 18h21', 'turquoise', 8),
  'RD-104': instrument(`<g transform="translate(160 97) rotate(14)">
    <rect x="-12" y="-75" width="24" height="24" rx="3" fill="url(#metal)"/>
    <rect x="-40" y="-60" width="80" height="128" rx="12" fill="midnightblue"/>
    <rect x="-34" y="-56" width="66" height="120" rx="10"/>
    <rect x="-27" y="-39" width="52" height="39" rx="3" fill="rgb(33,56,73)"/>
    <path d="M-20 -18h7m4-9h9v14h-9zM6-27h9v14H6z" fill="none" stroke="aquamarine" stroke-width="2"/>
    <circle cy="24" r="12" fill="teal"/><path d="M-22 47h17m9 0h17" stroke-width="6"/></g>`),
  'RD-105': instrument(`<path d="M81 65l34-24h126l-35 24z"/><path d="M206 65l35-24v89l-35 25z" fill="slategray"/>
    <rect x="81" y="65" width="125" height="90" rx="3"/><ellipse cx="159" cy="53" rx="41" ry="10" fill="url(#metal)"/>
    <ellipse cx="159" cy="53" rx="33" ry="7" fill="rgb(40,64,83)"/>
    <rect x="94" y="77" width="61" height="28" rx="3" fill="midnightblue"/>
    <path d="M103 92h41" stroke="turquoise" stroke-width="3"/><g transform="translate(180 91)">${dial}</g>
    <path d="M96 120h94m-94 8h94m-94 8h94" stroke-width="3"/>`),
  'RD-106': instrument(`<path d="M52 130l39-24h177l-38 24z"/><path d="M52 130h178v24H52z" fill="midnightblue"/>
    <path d="M230 130l38-24v23l-38 25z" fill="slategray"/>
    <path d="M80 125V66h40v59zm116 0V66h44v59z" fill="url(#panel)"/>
    <rect x="97" y="75" width="124" height="24" rx="4" fill="url(#metal)"/>
    <rect x="132" y="63" width="48" height="48" rx="5" fill="slategray"/>
    <path d="M140 63h13v48h-13z" fill="teal"/><circle cx="212" cy="142" r="5" fill="tomato"/>`),
  'RD-107': analyzer('M67 116q21-1 40-17t13-14q7 18 43 26', 'gold', 4),
  'RD-108': probe(true),
  'RD-109': probe(false),
  'RD-110': analyzer('M67 118h18l5-30 4 30h18l5-40 4 40h20l5-20 3 20h14', 'skyblue', 2),
}
