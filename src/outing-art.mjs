// Small enamel-style illustrations. Only the static artwork is rendered, never the title.
const heart = '<path fill="#ff7789" d="M0 2C-5-5-15 3 0 12 15 3 5-5 0 2"/>';
const scenes = [
  [
    /猫|喵/,
    '#fff0d9',
    `
    <path fill="#ed9857" d="M12 35Q9 29 13 24L12 10Q12 7 23 15Q30 13 35 15Q45 6 45 11L44 24Q52 41 31 43Z"/>
    <path fill="#fff9ea" d="M13 32Q23 29 26 20Q29 16 32 20Q35 29 45 32L42 39H16Z"/>
    <path stroke="#9e572a" stroke-width="3" d="M25 15v3m7-3v3"/>
    <path stroke="#503744" stroke-width="3.2" d="M20 25v1m18-1v1M28 28h2"/>
    <path stroke="#f99486" stroke-width="3" d="M16 30h3m20 0h3"/>
    <circle cx="45" cy="42" r="7" fill="none" stroke="#4992cf" stroke-width="4"/>
    <path fill="#5cb2eb" d="M10 34H46Q46 54 33 54H23Q10 54 10 34"/>
    <path stroke="#fff" stroke-width="6" d="M19 35v2m18-2v2"/><path stroke="#98dbfc" stroke-width="3" d="M16 43l3 5"/>
  `,
  ],
  [
    /电影|影院|影城|追剧|放映/,
    '#e0efff',
    `
    <g transform="rotate(-6 32 32)">
    <rect x="11" y="23" width="42" height="30" rx="5" fill="#3562ae"/>
    <path fill="#528de3" d="M11 28H53V36Q33 50 11 48Z"/>
    <path stroke="#243c6c" stroke-width="9" d="M15 26h34M14 19L48 11"/>
    <path stroke="#fff" stroke-width="5" stroke-linecap="butt" d="M17 21l6 9m7-9 6 9m7-9 6 9M15 23l4-10m9 7 4-10m9 7 4-10"/>
    <path fill="white" d="M28 35Q28 33 30 34L40 40Q42 41 40 42L30 48Q28 49 28 47Z"/></g>
  `,
  ],
  [
    /野餐|露营|帐篷|草地/,
    '#dcf7e9',
    `
    <circle cx="45" cy="16" r="8" fill="#ffbc53"/>
    <path fill="#36afa2" d="M47 18l11 19h-5l7 10H36Z"/>
    <path fill="#ed8748" d="M6 50L24 16H39L56 50Z"/>
    <path fill="#ffbd65" d="M6 50L24 16L40 50Z"/>
    <path fill="#396580" d="M16 50L24 31L31 50Z"/>
    <path stroke="#fff7db" stroke-width="3" d="M33 24l8 17m0-12 5 11"/>
    <path stroke="#48bc8e" stroke-width="4" d="M7 52H57"/>
  `,
  ],
  [
    /徒步|山|远足|公园|散步|郊游|踏青|爬|日出|森林/,
    '#dff5ff',
    `
    <circle cx="45" cy="16" r="8" fill="#ffb85e"/>
    <path fill="#5a96df" d="M5 46L25 12Q27 9 29 12L50 46Z"/>
    <path fill="white" d="M16 27L25 12Q27 9 29 12L39 28L31 26L27 30L23 25Z"/>
    <path fill="#72d3ac" d="M5 47Q17 31 38 41L55 51H10Z"/>
    <path fill="#279e8d" d="M14 51Q31 36 55 37L59 49Q59 51 54 51Z"/>
    <path fill="#237d79" d="M46 20L57 36H52L59 44H33L40 36H36Z"/>
  `,
  ],
  [
    /演唱|音乐|唱歌|KTV|live|乐队|听歌|乐团|舞台|歌剧/i,
    '#eee9ff',
    `
    <circle cx="27" cy="34" r="21" fill="#525398"/><circle cx="27" cy="34" r="15" fill="none" stroke="#7471bd" stroke-width="2"/>
    <circle cx="27" cy="34" r="9" fill="#ff9e9e"/><circle cx="27" cy="34" r="3" fill="#fff"/>
    <path stroke="#a686ee" stroke-width="5" d="M42 32V15L55 11V28"/>
    <ellipse cx="37" cy="33" rx="7" ry="6" fill="#b297fa"/><ellipse cx="50" cy="29" rx="7" ry="6" fill="#b297fa"/>
  `,
  ],
  [
    /做饭|烘焙|下厨|烹|煮|做菜|火锅/,
    '#ffe6e5',
    `
    <path stroke="#fe967c" stroke-width="3" d="M26 16q-4-3 0-7m11 7q-4-3 0-7"/>
    <path stroke="#a14555" stroke-width="6" d="M7 33H57M28 20H36"/>
    <path fill="#fc7867" d="M11 30H53V42Q53 52 43 52H21Q11 52 11 42Z"/>
    <path fill="#de5457" d="M11 30H53V35H11Z"/><path fill="#ffa584" d="M10 28Q32 13 54 28Z"/>
    <path stroke="#ffe9d7" stroke-width="3" d="M9 28H55M17 39v3l2 3"/>
  `,
  ],
  [
    /展|美术|画|博物馆|艺术|手工/,
    '#f1eaff',
    `
    <g transform="rotate(-8 31 32)"><rect x="10" y="11" width="42" height="41" rx="5" fill="#9c83d6"/>
    <rect x="13" y="13" width="37" height="36" rx="3" fill="white"/>
    <path fill="#d4dfff" d="M17 17H46V45H17Z"/><circle cx="38" cy="24" r="5" fill="#ffac5c"/>
    <path fill="#8579ca" d="M17 42L33 29L46 43V45H17Z"/><path fill="#51bbaf" d="M17 30Q31 31 43 45H17Z"/></g>
    <g transform="translate(48 40) scale(1.3)">${heart}</g>
  `,
  ],
  [
    /羽毛球|网球|乒乓|球拍/,
    '#ddf7f2',
    `
    <g transform="rotate(36 31 32)"><path stroke="#26778f" stroke-width="7" d="M31 37V56"/>
    <ellipse cx="31" cy="24" rx="14" ry="17" fill="#f7ffff"/>
    <path stroke="#a9dedd" stroke-width="2" d="M24 11V38M31 8V40M38 11V38M19 17H43M18 24H44M19 31H43"/>
    <ellipse cx="31" cy="24" rx="14" ry="17" fill="none" stroke="#28b49d" stroke-width="4"/></g>
    <circle cx="46" cy="47" r="8" fill="#ffc34e"/><path stroke="white" stroke-width="2" d="M40 43Q48 43 49 53"/>
  `,
  ],
  [
    /吃|餐|烤|美食|小龙虾|寿司|面馆|料理/,
    '#ffebdb',
    `
    <g transform="rotate(32 32 32)">
    <path stroke="#af713b" stroke-width="4" d="M20 16V61M42 3V51"/>
    <path stroke="#ed8b42" stroke-width="15" stroke-dasharray="8 14" stroke-linecap="butt" d="M20 9V51M42 4V45"/>
    <path stroke="#6cb67a" stroke-width="15" stroke-dasharray="5 17" stroke-linecap="butt" d="M20 17V51M42 12V45"/>
    <path stroke="#c45446" stroke-width="16" stroke-dasharray="10 12" stroke-linecap="butt" d="M20 22V54M42 17V48"/>
    <path stroke="#ffcf89" stroke-width="2.5" d="M16 25v3m22-8v3M16 47v3m22-8v3"/>
    </g>
  `,
  ],
  [
    /咖啡|探店|茶|甜品|下午茶|喝/,
    '#ffeddd',
    `
    <path stroke="#c27756" stroke-width="5" fill="none" d="M42 25Q57 20 55 32T42 42"/>
    <path fill="#f6a667" d="M9 22H47Q47 51 32 51H24Q9 51 9 22"/>
    <ellipse cx="28" cy="22" rx="19" ry="5" fill="#fff"/><ellipse cx="28" cy="23" rx="15" ry="3" fill="#905239"/>
    <path stroke="#b96e53" stroke-width="4" d="M9 52H49"/><g transform="translate(28 32)">${heart}</g>
  `,
  ],
  [
    /摄影|拍照|拍.*照|相机|旅|打卡|游玩/,
    '#ddefff',
    `
    <path stroke="#4269ac" stroke-width="10" d="M26 16H38"/><rect x="7" y="17" width="50" height="34" rx="7" fill="#72b6ed"/>
    <path fill="#497dce" d="M7 26H57V41H7Z"/><circle cx="32" cy="34" r="13" fill="white"/>
    <circle cx="32" cy="34" r="10" fill="#234982"/><circle cx="29" cy="31" r="4" fill="#a8e0ff"/>
    <circle cx="49" cy="22" r="3" fill="#ffefb6"/>
  `,
  ],
  [
    /.*/,
    '#e5edff',
    `
    <g transform="rotate(-9 32 32)"><rect x="8" y="16" width="48" height="34" rx="6" fill="#79adef"/>
    <path fill="#5794e4" d="M10 48L32 29L54 48Q53 50 50 50H14Q11 50 10 48"/>
    <path fill="#aecfff" d="M9 19Q10 16 14 16H50Q54 16 55 19L32 37Z"/>
    <g transform="translate(32 26) scale(1.45)">${heart}</g></g>
  `,
  ],
];

export function outingArt(title) {
  const [, tint, drawing] = scenes.find(([pattern]) => pattern.test(title));
  return `<svg class="outing-art" aria-hidden="true" viewBox="0 0 64 64" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <rect width="64" height="64" rx="19" fill="${tint}"/>${drawing}
    <path fill="white" d="M11 5Q12 11 17 12Q12 13 11 18Q10 13 5 12Q10 11 11 5Z"/>
  </svg>`;
}
