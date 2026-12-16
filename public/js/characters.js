(function () {
  const SWEATER_COLORS = [
    '#e63946', // 빨강
    '#2a9d8f', // 초록
    '#3a5a9b', // 네이비
    '#e9c46a', // 머스타드
    '#9b5de5', // 라벤더
    '#f47264', // 코랄
    '#2ec4b6', // 민트
    '#9e2a2b', // 버건디
    '#4ea8de', // 스카이블루
    '#8d5b4c'  // 브라운
  ];

  function renderAccessory(accessoryIndex) {
    switch (accessoryIndex % 4) {
      case 0: // 산타 모자
        return `
          <path d="M29 31 C33 10, 56 8, 67 24 L69 31 Z" fill="#d62828" stroke="#221526" stroke-width="2.2" />
          <rect x="26" y="28" width="44" height="8" rx="4" fill="#fff8eb" stroke="#221526" stroke-width="2" />
          <circle cx="71" cy="24" r="5" fill="#fff8eb" stroke="#221526" stroke-width="2" />
        `;
      case 1: // 루돌프 뿔 머리띠
        return `
          <path d="M31 31 C31 20, 65 20, 65 31" fill="none" stroke="#8d5b4c" stroke-width="3.5" stroke-linecap="round" />
          <path d="M34 25 L26 11 M29 17 L23 18 M31 20 L35 13" stroke="#7f4f24" stroke-width="3.2" stroke-linecap="round" />
          <path d="M62 25 L70 11 M67 17 L73 18 M65 20 L61 13" stroke="#7f4f24" stroke-width="3.2" stroke-linecap="round" />
        `;
      case 2: // 별 리본 머리핀
        return `
          <circle cx="66" cy="30" r="6" fill="#ffd166" stroke="#221526" stroke-width="2" />
          <text x="66" y="33.5" font-size="9" text-anchor="middle">⭐</text>
        `;
      default: // 눈송이 비니
        return `
          <path d="M29 33 C30 14, 66 14, 67 33 Z" fill="#2a9d8f" stroke="#221526" stroke-width="2.2" />
          <rect x="27" y="29" width="42" height="7" rx="3.5" fill="#ffd166" stroke="#221526" stroke-width="2" />
          <circle cx="48" cy="14" r="5.5" fill="#fff8eb" stroke="#221526" stroke-width="2" />
        `;
    }
  }

  function renderHair(gender) {
    if (gender === 'female') {
      return `
        <!-- 여자: 볼륨 단발 + 옆머리 리본 포인트 -->
        <path d="M25 56 C22 33, 33 22, 48 22 C63 22, 74 33, 71 56 C70 66, 65 69, 63 63 L64 46 C59 38, 37 38, 32 46 L33 63 C31 69, 26 66, 25 56 Z" fill="#3a2334" stroke="#221526" stroke-width="2.2" />
        <path d="M31 38 C38 28, 58 28, 65 38 C59 35, 51 35, 48 39 C45 35, 37 35, 31 38 Z" fill="#3a2334" />
      `;
    }
    return `
      <!-- 남자: 깔끔한 숏컷 + 앞머리 -->
      <path d="M28 45 C27 28, 36 22, 48 22 C60 22, 69 28, 68 45 C64 36, 56 34, 52 38 C49 33, 40 34, 34 39 C31 37, 29 41, 28 45 Z" fill="#2c2233" stroke="#221526" stroke-width="2.2" />
    `;
  }

  function renderFace(gender, pose) {
    const blush = gender === 'female' ? 0.55 : 0.35;
    const eyelash =
      gender === 'female'
        ? `<path d="M36 45 L33 43 M60 45 L63 43" stroke="#221526" stroke-width="1.8" stroke-linecap="round" />`
        : '';

    let eyes = `
      <circle cx="40" cy="47" r="2.7" fill="#221526" />
      <circle cx="56" cy="47" r="2.7" fill="#221526" />
      <circle cx="41" cy="46" r="0.9" fill="#fff" />
      <circle cx="57" cy="46" r="0.9" fill="#fff" />
    `;
    let mouth = `<path d="M43 54 Q48 58.5 53 54" fill="none" stroke="#221526" stroke-width="2.2" stroke-linecap="round" />`;

    if (pose === 'celebrating') {
      eyes = `
        <path d="M36 47 Q40 42 44 47" fill="none" stroke="#221526" stroke-width="2.4" stroke-linecap="round" />
        <path d="M52 47 Q56 42 60 47" fill="none" stroke="#221526" stroke-width="2.4" stroke-linecap="round" />
      `;
      mouth = `<path d="M41 53 Q48 63 55 53 Z" fill="#e63946" stroke="#221526" stroke-width="2" />`;
    } else if (pose === 'nervous') {
      mouth = `<ellipse cx="48" cy="55" rx="3.2" ry="3.8" fill="#e63946" stroke="#221526" stroke-width="2" />`;
    } else if (pose === 'walking' || pose === 'stage_ready') {
      mouth = `<path d="M42 53 Q48 60 54 53" fill="none" stroke="#221526" stroke-width="2.3" stroke-linecap="round" />`;
    }

    return `
      ${eyelash}
      ${eyes}
      <ellipse cx="34.5" cy="52" rx="4" ry="2.4" fill="#ff758f" opacity="${blush}" />
      <ellipse cx="61.5" cy="52" rx="4" ry="2.4" fill="#ff758f" opacity="${blush}" />
      ${mouth}
    `;
  }

  function renderArms(pose, sweaterColor) {
    if (pose === 'celebrating') {
      return `
        <!-- 양팔 머리 위로 번쩍 (뽑은 선물 사진 액자를 받쳐 듦) -->
        <path d="M32 68 C20 55, 20 34, 29 22" fill="none" stroke="${sweaterColor}" stroke-width="8.5" stroke-linecap="round" />
        <path d="M64 68 C76 55, 76 34, 67 22" fill="none" stroke="${sweaterColor}" stroke-width="8.5" stroke-linecap="round" />
        <circle cx="29" cy="21" r="4.8" fill="#ffd9be" stroke="#221526" stroke-width="2" />
        <circle cx="67" cy="21" r="4.8" fill="#ffd9be" stroke="#221526" stroke-width="2" />
      `;
    }
    if (pose === 'walking') {
      return `
        <!-- 한 팔 번쩍! 저요저요 포즈 -->
        <path d="M31 70 C24 76, 22 83, 25 88" fill="none" stroke="${sweaterColor}" stroke-width="8" stroke-linecap="round" />
        <path d="M65 69 C76 56, 79 40, 74 28" fill="none" stroke="${sweaterColor}" stroke-width="8" stroke-linecap="round" />
        <circle cx="25" cy="88" r="4.5" fill="#ffd9be" stroke="#221526" stroke-width="2" />
        <circle cx="74" cy="27" r="4.8" fill="#ffd9be" stroke="#221526" stroke-width="2" />
      `;
    }
    if (pose === 'nervous') {
      return `
        <!-- 두 손 모으고 두근두근 -->
        <path d="M31 70 C28 78, 36 82, 43 80" fill="none" stroke="${sweaterColor}" stroke-width="8" stroke-linecap="round" />
        <path d="M65 70 C68 78, 60 82, 53 80" fill="none" stroke="${sweaterColor}" stroke-width="8" stroke-linecap="round" />
        <circle cx="45" cy="80" r="4.5" fill="#ffd9be" stroke="#221526" stroke-width="2" />
        <circle cx="51" cy="80" r="4.5" fill="#ffd9be" stroke="#221526" stroke-width="2" />
      `;
    }
    if (pose === 'stage_ready') {
      return `
        <path d="M31 70 C21 67, 20 56, 25 49" fill="none" stroke="${sweaterColor}" stroke-width="8" stroke-linecap="round" />
        <path d="M65 70 C75 67, 76 56, 71 49" fill="none" stroke="${sweaterColor}" stroke-width="8" stroke-linecap="round" />
        <circle cx="25" cy="48" r="4.5" fill="#ffd9be" stroke="#221526" stroke-width="2" />
        <circle cx="71" cy="48" r="4.5" fill="#ffd9be" stroke="#221526" stroke-width="2" />
      `;
    }
    return `
      <!-- seated / idle -->
      <path d="M31 70 C24 76, 23 84, 26 89" fill="none" stroke="${sweaterColor}" stroke-width="8" stroke-linecap="round" />
      <path d="M65 70 C72 76, 73 84, 70 89" fill="none" stroke="${sweaterColor}" stroke-width="8" stroke-linecap="round" />
      <circle cx="26" cy="89" r="4.4" fill="#ffd9be" stroke="#221526" stroke-width="2" />
      <circle cx="70" cy="89" r="4.4" fill="#ffd9be" stroke="#221526" stroke-width="2" />
    `;
  }

  function renderCharacterHTML({
    gender = 'male',
    colorIndex = 0,
    accessoryIndex = 0,
    pose = 'idle',
    size = 64
  } = {}) {
    const sweater = SWEATER_COLORS[colorIndex % SWEATER_COLORS.length];
    return `
      <span class="char-wrap">
        <svg class="char-svg" width="${size}" height="${size}" viewBox="0 0 96 104" xmlns="http://www.w3.org/2000/svg">
          <!-- 그림자 -->
          <ellipse cx="48" cy="98" rx="22" ry="5" fill="rgba(0,0,0,0.28)" />
          <!-- 다리 -->
          <rect x="37" y="84" width="8" height="12" rx="4" fill="#2b2d42" stroke="#221526" stroke-width="2" />
          <rect x="51" y="84" width="8" height="12" rx="4" fill="#2b2d42" stroke="#221526" stroke-width="2" />
          <!-- 몸통 (연말 스웨터) -->
          <path d="M30 66 C30 60, 66 60, 66 66 L69 87 C69 90, 27 90, 27 87 Z" fill="${sweater}" stroke="#221526" stroke-width="2.4" />
          <!-- 스웨터 하얀 목도리/카라 포인트 -->
          <path d="M37 64 Q48 70 59 64" fill="none" stroke="#fff8eb" stroke-width="4" stroke-linecap="round" />
          <!-- 팔 -->
          ${renderArms(pose, sweater)}
          <!-- 얼굴 -->
          <circle cx="48" cy="46" r="19" fill="#ffd9be" stroke="#221526" stroke-width="2.4" />
          <!-- 머리카락 -->
          ${renderHair(gender)}
          <!-- 표정 -->
          ${renderFace(gender, pose)}
          <!-- 연말 액세서리 -->
          ${renderAccessory(accessoryIndex)}
        </svg>
      </span>
    `;
  }

  window.Characters = {
    renderCharacterHTML
  };
})();
