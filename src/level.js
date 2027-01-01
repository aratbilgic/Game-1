(function () {
  window.Game = window.Game || {};

  function circleIntersectsRect(cx, cy, r, rx, ry, rw, rh) {
    var nearX = cx < rx ? rx : cx > rx + rw ? rx + rw : cx;
    var nearY = cy < ry ? ry : cy > ry + rh ? ry + rh : cy;
    var dx = cx - nearX;
    var dy = cy - nearY;
    return dx * dx + dy * dy <= r * r;
  }

  function cutHitsCircle(atk, x, y, radius) {
    var dx = Math.max(0, Math.abs(atk.cx - x) - (atk.halfSpan || 0));
    var dy = Math.max(0, Math.abs(atk.cy - y) - (atk.halfSpanY || 0));
    return Math.hypot(dx, dy) <= atk.radius + radius;
  }

  function Level(musical) {
    this.spawn = { x: 80, y: 484 };
    this.fireTrialSpawn = {"x": 48320, "y": -341};
    this.fireTrialCheckpointId = 23;
    this.bossArenaX = 90716;
    this.bounds = {"minX": -40, "maxX": 92356, "minY": -2927, "maxY": 960};

    // 10-Act Grand 5-Minute Speedrun World
    this.biomes = [
      {"id": 0, "palette": 0, "startX": -100, "endX": 11470, "name": "RÜZGARIN UYANIŞI", "sub": "Bölge I · Akış, Kombo & Bash"},
      {"id": 1, "palette": 0, "startX": 11470, "endX": 20765, "name": "ZÜMRÜT POGO VADİSİ", "sub": "Bölge II · Pogo Zincirleri & Dikenli Adalar"},
      {"id": 2, "palette": 1, "startX": 20765, "endX": 29706, "name": "PENÇE KULESİ", "sub": "Bölge III · Büyük Dikey Tırmanış"},
      {"id": 3, "palette": 1, "startX": 29706, "endX": 40232, "name": "KRİSTAL RÜZGÂR KÖPRÜLERİ", "sub": "Bölge IV · Çöken Köprüler & Hava Akımları"},
      {"id": 4, "palette": 2, "startX": 40232, "endX": 48242, "name": "MÜHÜR SALONU", "sub": "Bölge V · Kasırga, Great Slash & Taş Muhafız"},
      {"id": 5, "palette": 2, "startX": 48242, "endX": 56207, "name": "KOR TAPINAĞI", "sub": "Bölge VI · Alev Çekirdeği, Katon & Kanatlar"},
      {"id": 6, "palette": 2, "startX": 56207, "endX": 67018, "name": "ALEV KANYONU", "sub": "Bölge VII · Alev Kanatları & Gök Köprüleri"},
      {"id": 7, "palette": 2, "startX": 67018, "endX": 75379, "name": "GÖK BACASI", "sub": "Bölge VIII · Volkanik Dikey Yükseliş"},
      {"id": 8, "palette": 3, "startX": 75379, "endX": 84779, "name": "FIRTINA VE KOR SINAVI", "sub": "Bölge IX · Kinetik Sentez & Kor Şövalyesi"},
      {"id": 9, "palette": 3, "startX": 84779, "endX": 92416, "name": "ZİRVE SUNAKI", "sub": "Bölge X · Zirve Bekçisi & Altın Ruh Ağacı"}
    ];

    this.platformDefs = [
      {"x": -40, "y": 520, "w": 1020, "h": 260},
      {"x": 1135, "y": 485, "w": 620, "h": 420},
      {"x": 1920, "y": 440, "w": 420, "h": 380},
      {"x": 2515, "y": 405, "w": 480, "h": 380},
      {"x": 3170, "y": 430, "w": 480, "h": 380},
      {"x": 3825, "y": 405, "w": 800, "h": 420},
      {"x": 4625, "y": 405, "w": 720, "h": 360},
      {"x": 4990, "y": 115, "w": 145, "h": 22},
      {"x": 5285, "y": 315, "w": 520, "h": 420},
      {"x": 5985, "y": 285, "w": 380, "h": 380},
      {"x": 6565, "y": 240, "w": 400, "h": 380},
      {"x": 7155, "y": 275, "w": 460, "h": 380},
      {"x": 8575, "y": 160, "w": 520, "h": 420},
      {"x": 9270, "y": 200, "w": 960, "h": 420},
      {"x": 10415, "y": 245, "w": 380, "h": 380},
      {"x": 10990, "y": 285, "w": 480, "h": 380},
      {"x": 12035, "y": -60, "w": 130, "h": 22},
      {"x": 12515, "y": 165, "w": 440, "h": 440},
      {"x": 13120, "y": 165, "w": 740, "h": 420},
      {"x": 15165, "y": 75, "w": 420, "h": 440},
      {"x": 15810, "y": 127, "w": 124, "h": 34},
      {"x": 16075, "y": -145, "w": 420, "h": 460},
      {"x": 17820, "y": -5, "w": 460, "h": 440},
      {"x": 18455, "y": 25, "w": 860, "h": 420},
      {"x": 20285, "y": 60, "w": 480, "h": 420},
      {"x": 20765, "y": 60, "w": 354, "h": 460},
      {"x": 20895, "y": -328, "w": 44, "h": 276},
      {"x": 21107, "y": -260, "w": 304, "h": 640},
      {"x": 21183, "y": -648, "w": 44, "h": 276},
      {"x": 21395, "y": -580, "w": 304, "h": 960},
      {"x": 21471, "y": -968, "w": 44, "h": 276},
      {"x": 21683, "y": -900, "w": 304, "h": 1280},
      {"x": 21759, "y": -1288, "w": 44, "h": 276},
      {"x": 21971, "y": -1220, "w": 480, "h": 1600},
      {"x": 21624, "y": -1330, "w": 130, "h": 22},
      {"x": 22599, "y": -1220, "w": 124, "h": 34, "crumble": true},
      {"x": 22871, "y": -1220, "w": 124, "h": 34, "crumble": true},
      {"x": 23130, "y": -1220, "w": 310, "h": 400},
      {"x": 23588, "y": -1220, "w": 124, "h": 34, "crumble": true},
      {"x": 23860, "y": -1220, "w": 124, "h": 34, "crumble": true},
      {"x": 24132, "y": -1220, "w": 420, "h": 420},
      {"x": 24787, "y": -1025, "w": 210, "h": 340},
      {"x": 25232, "y": -830, "w": 210, "h": 340},
      {"x": 25677, "y": -635, "w": 210, "h": 340},
      {"x": 26122, "y": -440, "w": 210, "h": 340},
      {"x": 26567, "y": -245, "w": 440, "h": 340},
      {"x": 27007, "y": -245, "w": 356, "h": 460},
      {"x": 27137, "y": -633, "w": 44, "h": 276},
      {"x": 27351, "y": -565, "w": 306, "h": 640},
      {"x": 27427, "y": -953, "w": 44, "h": 276},
      {"x": 27641, "y": -885, "w": 480, "h": 960},
      {"x": 28356, "y": -695, "w": 210, "h": 340},
      {"x": 28801, "y": -505, "w": 210, "h": 340},
      {"x": 29246, "y": -315, "w": 460, "h": 340},
      {"x": 29856, "y": -315, "w": 124, "h": 34, "crumble": true},
      {"x": 30130, "y": -315, "w": 124, "h": 34, "crumble": true},
      {"x": 30389, "y": -315, "w": 310, "h": 400},
      {"x": 30849, "y": -315, "w": 124, "h": 34, "crumble": true},
      {"x": 31123, "y": -315, "w": 124, "h": 34, "crumble": true},
      {"x": 31382, "y": -315, "w": 310, "h": 400},
      {"x": 31842, "y": -315, "w": 124, "h": 34, "crumble": true},
      {"x": 32116, "y": -315, "w": 440, "h": 420},
      {"x": 32790, "y": -263, "w": 124, "h": 34},
      {"x": 33066, "y": -550, "w": 420, "h": 460},
      {"x": 34456, "y": -700, "w": 145, "h": 22},
      {"x": 34751, "y": -500, "w": 460, "h": 420},
      {"x": 36536, "y": -380, "w": 440, "h": 440},
      {"x": 37128, "y": -380, "w": 124, "h": 34, "crumble": true},
      {"x": 37404, "y": -380, "w": 124, "h": 34, "crumble": true},
      {"x": 37663, "y": -380, "w": 310, "h": 400},
      {"x": 38125, "y": -380, "w": 124, "h": 34, "crumble": true},
      {"x": 38401, "y": -380, "w": 124, "h": 34, "crumble": true},
      {"x": 38677, "y": -380, "w": 460, "h": 420},
      {"x": 39312, "y": -360, "w": 920, "h": 420},
      {"x": 40232, "y": -360, "w": 960, "h": 460},
      {"x": 40896, "y": -790, "w": 112, "h": 280},
      {"x": 41372, "y": -395, "w": 380, "h": 380},
      {"x": 41947, "y": -435, "w": 420, "h": 380},
      {"x": 42092, "y": -600, "w": 130, "h": 22},
      {"x": 42552, "y": -400, "w": 440, "h": 380},
      {"x": 42992, "y": -400, "w": 940, "h": 460},
      {"x": 43636, "y": -830, "w": 112, "h": 280},
      {"x": 45022, "y": -320, "w": 420, "h": 440},
      {"x": 45612, "y": -305, "w": 860, "h": 420},
      {"x": 46472, "y": -305, "w": 1040, "h": 500},
      {"x": 46682, "y": -440, "w": 130, "h": 22},
      {"x": 47112, "y": -440, "w": 130, "h": 22},
      {"x": 47291, "y": -915, "w": 112, "h": 460},
      {"x": 47662, "y": -305, "w": 580, "h": 420},
      {"x": 48242, "y": -305, "w": 740, "h": 480},
      {"x": 48392, "y": -460, "w": 130, "h": 22},
      {"x": 48982, "y": -200, "w": 640, "h": 360},
      {"x": 49492, "y": -430, "w": 1020, "h": 580},
      {"x": 49826, "y": -1040, "w": 112, "h": 460},
      {"x": 51112, "y": -475, "w": 210, "h": 36},
      {"x": 51545, "y": -752, "w": 130, "h": 22},
      {"x": 51922, "y": -520, "w": 440, "h": 420},
      {"x": 52362, "y": -520, "w": 960, "h": 460},
      {"x": 53026, "y": -1130, "w": 112, "h": 460},
      {"x": 53932, "y": -465, "w": 210, "h": 36},
      {"x": 54752, "y": -410, "w": 460, "h": 420},
      {"x": 55387, "y": -380, "w": 820, "h": 420},
      {"x": 56837, "y": -415, "w": 210, "h": 36},
      {"x": 57284, "y": -687, "w": 130, "h": 22},
      {"x": 57677, "y": -450, "w": 210, "h": 36},
      {"x": 58517, "y": -485, "w": 440, "h": 420},
      {"x": 59947, "y": -450, "w": 440, "h": 420},
      {"x": 61027, "y": -400, "w": 210, "h": 36},
      {"x": 61877, "y": -350, "w": 460, "h": 420},
      {"x": 62492, "y": -335, "w": 124, "h": 34, "crumble": true},
      {"x": 62771, "y": -320, "w": 124, "h": 34, "crumble": true},
      {"x": 63030, "y": -320, "w": 310, "h": 400},
      {"x": 63495, "y": -305, "w": 124, "h": 34, "crumble": true},
      {"x": 63774, "y": -290, "w": 124, "h": 34, "crumble": true},
      {"x": 64053, "y": -290, "w": 440, "h": 420},
      {"x": 65598, "y": -190, "w": 460, "h": 440},
      {"x": 66058, "y": -190, "w": 960, "h": 460},
      {"x": 66722, "y": -800, "w": 112, "h": 460},
      {"x": 67018, "y": -190, "w": 358, "h": 460},
      {"x": 67148, "y": -588, "w": 44, "h": 286},
      {"x": 67364, "y": -520, "w": 308, "h": 650},
      {"x": 67440, "y": -918, "w": 44, "h": 286},
      {"x": 67656, "y": -850, "w": 308, "h": 980},
      {"x": 67732, "y": -1248, "w": 44, "h": 286},
      {"x": 67948, "y": -1180, "w": 308, "h": 1310},
      {"x": 68024, "y": -1578, "w": 44, "h": 286},
      {"x": 68240, "y": -1510, "w": 480, "h": 1640},
      {"x": 67889, "y": -1620, "w": 130, "h": 22},
      {"x": 68872, "y": -1510, "w": 124, "h": 34, "crumble": true},
      {"x": 69148, "y": -1510, "w": 124, "h": 34, "crumble": true},
      {"x": 69407, "y": -1510, "w": 310, "h": 400},
      {"x": 69869, "y": -1510, "w": 124, "h": 34, "crumble": true},
      {"x": 70145, "y": -1510, "w": 124, "h": 34, "crumble": true},
      {"x": 70421, "y": -1510, "w": 420, "h": 420},
      {"x": 70841, "y": -1510, "w": 920, "h": 460},
      {"x": 71465, "y": -2120, "w": 112, "h": 460},
      {"x": 72001, "y": -1320, "w": 210, "h": 340},
      {"x": 72451, "y": -1130, "w": 210, "h": 340},
      {"x": 72901, "y": -940, "w": 210, "h": 340},
      {"x": 73351, "y": -750, "w": 210, "h": 340},
      {"x": 73801, "y": -560, "w": 460, "h": 340},
      {"x": 74261, "y": -560, "w": 358, "h": 460},
      {"x": 74391, "y": -958, "w": 44, "h": 286},
      {"x": 74607, "y": -890, "w": 308, "h": 650},
      {"x": 74683, "y": -1288, "w": 44, "h": 286},
      {"x": 74899, "y": -1220, "w": 480, "h": 980},
      {"x": 75554, "y": -1240, "w": 820, "h": 420},
      {"x": 77374, "y": -1355, "w": 420, "h": 420},
      {"x": 78399, "y": -1664, "w": 130, "h": 22},
      {"x": 78899, "y": -1427, "w": 420, "h": 440},
      {"x": 79558, "y": -1375, "w": 124, "h": 34},
      {"x": 79839, "y": -1662, "w": 440, "h": 460},
      {"x": 80919, "y": -1627, "w": 210, "h": 36},
      {"x": 81769, "y": -1592, "w": 460, "h": 420},
      {"x": 82229, "y": -1592, "w": 1080, "h": 500},
      {"x": 82439, "y": -1727, "w": 130, "h": 22},
      {"x": 82869, "y": -1727, "w": 130, "h": 22},
      {"x": 83088, "y": -2202, "w": 112, "h": 460},
      {"x": 84299, "y": -1727, "w": 480, "h": 420},
      {"x": 84959, "y": -1772, "w": 380, "h": 380},
      {"x": 85529, "y": -1827, "w": 420, "h": 380},
      {"x": 85674, "y": -1992, "w": 130, "h": 22},
      {"x": 86144, "y": -1877, "w": 460, "h": 380},
      {"x": 87204, "y": -1927, "w": 210, "h": 36},
      {"x": 88014, "y": -1977, "w": 460, "h": 420},
      {"x": 88474, "y": -1977, "w": 920, "h": 460},
      {"x": 89098, "y": -2587, "w": 112, "h": 460},
      {"x": 89544, "y": -1997, "w": 124, "h": 34, "crumble": true},
      {"x": 89818, "y": -2017, "w": 124, "h": 34, "crumble": true},
      {"x": 90092, "y": -2037, "w": 124, "h": 34, "crumble": true},
      {"x": 90366, "y": -2037, "w": 380, "h": 420},
      {"x": 90876, "y": -2057, "w": 1360, "h": 560},
      {"x": 91126, "y": -2197, "w": 145, "h": 22},
      {"x": 91636, "y": -2197, "w": 145, "h": 22}
    ];

    this.updrafts = [
      {"x": 15670, "y": -290, "w": 92, "h": 470},
      {"x": 32641, "y": -695, "w": 92, "h": 485},
      {"x": 79404, "y": -1807, "w": 92, "h": 485}
    ];

    // One uninterrupted bramble bed per chosen shelf. Preserve both landing ends.
    this.thorns = [
      { x: 4050, y: 371, w: 126, h: 34 },
      { x: 9550, y: 166, w: 152, h: 34 },
      { x: 13394, y: 131, w: 156, h: 34 },
      { x: 18705, y: -9, w: 148, h: 34 },
      { x: 23235, y: -1254, w: 100, h: 34 },
      { x: 24861, y: -1059, w: 56, h: 34 },
      { x: 25751, y: -669, w: 56, h: 34 },
      { x: 28430, y: -729, w: 56, h: 34 },
      { x: 30494, y: -349, w: 100, h: 34 },
      { x: 31487, y: -349, w: 100, h: 34 },
      { x: 37768, y: -414, w: 100, h: 34 },
      { x: 39616, y: -394, w: 166, h: 34 },
      { x: 45922, y: -339, w: 162, h: 34 },
      { x: 55649, y: -414, w: 158, h: 34 },
      { x: 63135, y: -354, w: 100, h: 34 },
      { x: 69512, y: -1544, w: 100, h: 34 },
      { x: 72075, y: -1354, w: 56, h: 34 },
      { x: 72975, y: -974, w: 56, h: 34 },
      { x: 75846, y: -1274, w: 164, h: 34 }
    ];

    this.sporeDefs = [
      {"x": 15872, "y": 127, "radius": 22},
      {"x": 32852, "y": -263, "radius": 22},
      {"x": 79620, "y": -1375, "radius": 22}
    ];

    this.secretDefs = [
      {"x": 5062, "y": 75},
      {"x": 12100, "y": -102},
      {"x": 21689, "y": -1372},
      {"x": 34528, "y": -740},
      {"x": 42157, "y": -642},
      {"x": 51610, "y": -794},
      {"x": 57349, "y": -729},
      {"x": 67954, "y": -1662},
      {"x": 78464, "y": -1706},
      {"x": 85739, "y": -2034}
    ];

    this.elementCoreDefs = [
      {"x": 48602, "y": -361, "element": "fire"},
      {"x": 48457, "y": -501, "element": "wind"}
    ];

    this.enemyDefs = [
      {"kind": "walker", "x": 1352, "y": 469, "range": 48, "hp": 1},
      {"kind": "wing", "x": 3410, "y": 335, "range": 60, "hp": 1},
      {"kind": "walker", "x": 4063, "y": 389, "range": 48, "hp": 1},
      {"kind": "walker", "x": 9480, "y": 184, "range": 48, "hp": 1},
      {"kind": "walker", "x": 9855, "y": 184, "range": 48, "hp": 1},
      {"kind": "walker", "x": 13361, "y": 149, "range": 48, "hp": 1},
      {"kind": "wing", "x": 14510, "y": -59, "range": 65, "hp": 1},
      {"kind": "wing", "x": 17155, "y": -231, "range": 65, "hp": 1},
      {"kind": "walker", "x": 18655, "y": 9, "range": 48, "hp": 1},
      {"kind": "walker", "x": 18980, "y": 9, "range": 48, "hp": 1},
      {"kind": "wing", "x": 23285, "y": -1325, "range": 60, "hp": 1},
      {"kind": "wing", "x": 30544, "y": -420, "range": 60, "hp": 1},
      {"kind": "wing", "x": 35871, "y": -598, "range": 65, "hp": 1},
      {"kind": "wing", "x": 37818, "y": -485, "range": 60, "hp": 1},
      {"kind": "walker", "x": 39510, "y": -376, "range": 48, "hp": 1},
      {"kind": "walker", "x": 39828, "y": -376, "range": 48, "hp": 1},
      {"kind": "walker", "x": 40442, "y": -376, "range": 50, "hp": 2},
      {"kind": "wing", "x": 40592, "y": -465, "range": 65, "hp": 1},
      {"kind": "wing", "x": 42157, "y": -530, "range": 60, "hp": 1},
      {"kind": "walker", "x": 43202, "y": -416, "range": 50, "hp": 2},
      {"kind": "wing", "x": 43352, "y": -505, "range": 65, "hp": 1},
      {"kind": "wing", "x": 44592, "y": -510, "range": 65, "hp": 1},
      {"kind": "walker", "x": 45877, "y": -321, "range": 48, "hp": 2},
      {"kind": "miniboss", "x": 46992, "y": -357, "range": 110, "hp": 10, "name": "TAŞ MUHAFIZ"},
      {"kind": "emberDummy", "x": 50132, "y": -454, "range": 36, "hp": 8},
      {"kind": "wing", "x": 50895, "y": -585, "range": 65, "hp": 2},
      {"kind": "walker", "x": 52572, "y": -536, "range": 50, "hp": 2},
      {"kind": "wing", "x": 52722, "y": -625, "range": 65, "hp": 2},
      {"kind": "wing", "x": 53709, "y": -626, "range": 65, "hp": 2},
      {"kind": "walker", "x": 55629, "y": -396, "range": 48, "hp": 2},
      {"kind": "wing", "x": 56604, "y": -530, "range": 65, "hp": 2},
      {"kind": "wing", "x": 57444, "y": -565, "range": 65, "hp": 2},
      {"kind": "wing", "x": 60789, "y": -558, "range": 65, "hp": 2},
      {"kind": "wing", "x": 61639, "y": -508, "range": 65, "hp": 2},
      {"kind": "wing", "x": 63185, "y": -425, "range": 60, "hp": 2},
      {"kind": "wing", "x": 65163, "y": -385, "range": 65, "hp": 2},
      {"kind": "walker", "x": 66268, "y": -206, "range": 50, "hp": 2},
      {"kind": "wing", "x": 66418, "y": -295, "range": 65, "hp": 2},
      {"kind": "wing", "x": 66628, "y": -295, "range": 65, "hp": 2},
      {"kind": "wing", "x": 69562, "y": -1615, "range": 60, "hp": 2},
      {"kind": "walker", "x": 71051, "y": -1526, "range": 50, "hp": 2},
      {"kind": "wing", "x": 71201, "y": -1615, "range": 65, "hp": 2},
      {"kind": "walker", "x": 75811, "y": -1256, "range": 48, "hp": 2},
      {"kind": "wing", "x": 78464, "y": -1579, "range": 65, "hp": 2},
      {"kind": "wing", "x": 80681, "y": -1778, "range": 65, "hp": 2},
      {"kind": "wing", "x": 81531, "y": -1743, "range": 65, "hp": 2},
      {"kind": "miniboss", "x": 82769, "y": -1644, "range": 110, "hp": 12, "name": "KOR ŞÖVALYESİ"},
      {"kind": "wing", "x": 85739, "y": -1922, "range": 60, "hp": 2},
      {"kind": "wing", "x": 86987, "y": -2035, "range": 65, "hp": 2},
      {"kind": "walker", "x": 88684, "y": -1993, "range": 50, "hp": 2},
      {"kind": "wing", "x": 88834, "y": -2082, "range": 65, "hp": 2},
      {"kind": "boss", "x": 91496, "y": -2109, "range": 140, "hp": 24, "name": "ZİRVE BEKÇİSİ"}
    ];

    this.orbDefs = [
      {"x": 4810, "y": 295},
      {"x": 5060, "y": 230},
      {"x": 7800, "y": 165},
      {"x": 8075, "y": 120},
      {"x": 8350, "y": 75},
      {"x": 19500, "y": -85},
      {"x": 19780, "y": -55},
      {"x": 20060, "y": -25},
      {"x": 25114, "y": -966},
      {"x": 26004, "y": -576},
      {"x": 28683, "y": -638},
      {"x": 33671, "y": -660},
      {"x": 33956, "y": -635},
      {"x": 34241, "y": -610},
      {"x": 34526, "y": -585},
      {"x": 51766, "y": -597},
      {"x": 54593, "y": -538},
      {"x": 57513, "y": -532},
      {"x": 59142, "y": -595},
      {"x": 59432, "y": -565},
      {"x": 59722, "y": -535},
      {"x": 61710, "y": -475},
      {"x": 72331, "y": -1263},
      {"x": 73231, "y": -883},
      {"x": 76559, "y": -1350},
      {"x": 76854, "y": -1395},
      {"x": 77149, "y": -1440},
      {"x": 81602, "y": -1710},
      {"x": 83494, "y": -1702},
      {"x": 83784, "y": -1757},
      {"x": 84074, "y": -1812},
      {"x": 87858, "y": -2052}
    ];

    this.crystalDefs = [
      {"x": 40932, "y": -510, "w": 40, "h": 150, "kind": "heavy"},
      {"x": 43672, "y": -550, "w": 40, "h": 150, "kind": "heavy"},
      {"x": 47327, "y": -455, "w": 40, "h": 150, "kind": "heavy", "lockedBy": 23},
      {"x": 49862, "y": -580, "w": 40, "h": 150, "kind": "ash"},
      {"x": 53062, "y": -670, "w": 40, "h": 150, "kind": "ash"},
      {"x": 66758, "y": -340, "w": 40, "h": 150, "kind": "ash"},
      {"x": 67484, "y": -704, "w": 172, "h": 28, "kind": "ash"},
      {"x": 71501, "y": -1660, "w": 40, "h": 150, "kind": "ash"},
      {"x": 74435, "y": -744, "w": 172, "h": 28, "kind": "ash"},
      {"x": 83124, "y": -1742, "w": 40, "h": 150, "kind": "ash", "lockedBy": 46},
      {"x": 89134, "y": -2127, "w": 40, "h": 150, "kind": "ash"}
    ];

    this.pogoOrbDefs = [
      {"x": 11660, "y": 190},
      {"x": 11880, "y": 160},
      {"x": 12100, "y": 130},
      {"x": 12320, "y": 100},
      {"x": 14050, "y": 82},
      {"x": 14280, "y": 64},
      {"x": 14510, "y": 46},
      {"x": 14740, "y": 28},
      {"x": 14970, "y": 10},
      {"x": 16685, "y": -182},
      {"x": 16920, "y": -154},
      {"x": 17155, "y": -126},
      {"x": 17390, "y": -98},
      {"x": 17625, "y": -70},
      {"x": 35401, "y": -541},
      {"x": 35636, "y": -517},
      {"x": 35871, "y": -493},
      {"x": 36106, "y": -469},
      {"x": 36341, "y": -445},
      {"x": 44122, "y": -445},
      {"x": 44357, "y": -425},
      {"x": 44592, "y": -405},
      {"x": 44827, "y": -385},
      {"x": 50800, "y": -497},
      {"x": 51610, "y": -542},
      {"x": 53614, "y": -538},
      {"x": 54434, "y": -483},
      {"x": 56509, "y": -442},
      {"x": 57349, "y": -477},
      {"x": 58189, "y": -512},
      {"x": 60694, "y": -470},
      {"x": 61544, "y": -420},
      {"x": 64683, "y": -330},
      {"x": 64923, "y": -305},
      {"x": 65163, "y": -280},
      {"x": 65403, "y": -255},
      {"x": 77984, "y": -1438},
      {"x": 78224, "y": -1456},
      {"x": 78464, "y": -1474},
      {"x": 78704, "y": -1492},
      {"x": 80586, "y": -1690},
      {"x": 81436, "y": -1655},
      {"x": 86892, "y": -1947},
      {"x": 87702, "y": -1997}
    ];

    this.checkpointDefs = [
      {"id": 0, "x": 80, "y": 520, "active": true},
      {"id": 1, "x": 4545, "y": 405, "active": false},
      {"id": 2, "x": 9015, "y": 160, "active": false},
      {"id": 3, "x": 11390, "y": 285, "active": false},
      {"id": 4, "x": 12875, "y": 165, "active": false},
      {"id": 5, "x": 15505, "y": 75, "active": false},
      {"id": 6, "x": 18200, "y": -5, "active": false},
      {"id": 7, "x": 20685, "y": 60, "active": false},
      {"id": 8, "x": 21725, "y": -900, "active": false},
      {"id": 9, "x": 22371, "y": -1220, "active": false},
      {"id": 10, "x": 24472, "y": -1220, "active": false},
      {"id": 11, "x": 26927, "y": -245, "active": false},
      {"id": 12, "x": 28041, "y": -885, "active": false},
      {"id": 13, "x": 29626, "y": -315, "active": false},
      {"id": 14, "x": 32476, "y": -315, "active": false},
      {"id": 15, "x": 35131, "y": -500, "active": false},
      {"id": 16, "x": 36896, "y": -380, "active": false},
      {"id": 17, "x": 39057, "y": -380, "active": false},
      {"id": 18, "x": 40152, "y": -360, "active": false},
      {"id": 19, "x": 41112, "y": -360, "active": false},
      {"id": 20, "x": 43852, "y": -400, "active": false},
      {"id": 21, "x": 46552, "y": -305, "active": false},
      {"id": 22, "x": 47447, "y": -305, "active": false},
      {"id": 23, "x": 48332, "y": -305, "active": false},
      {"id": 24, "x": 50432, "y": -430, "active": false},
      {"id": 25, "x": 52282, "y": -520, "active": false},
      {"id": 26, "x": 53242, "y": -520, "active": false},
      {"id": 27, "x": 55132, "y": -410, "active": false},
      {"id": 28, "x": 56127, "y": -380, "active": false},
      {"id": 29, "x": 58877, "y": -485, "active": false},
      {"id": 30, "x": 60307, "y": -450, "active": false},
      {"id": 31, "x": 62257, "y": -350, "active": false},
      {"id": 32, "x": 64413, "y": -290, "active": false},
      {"id": 33, "x": 65978, "y": -190, "active": false},
      {"id": 34, "x": 66938, "y": -190, "active": false},
      {"id": 35, "x": 67990, "y": -1180, "active": false},
      {"id": 36, "x": 68640, "y": -1510, "active": false},
      {"id": 37, "x": 71681, "y": -1510, "active": false},
      {"id": 38, "x": 74181, "y": -560, "active": false},
      {"id": 39, "x": 75299, "y": -1220, "active": false},
      {"id": 40, "x": 77714, "y": -1355, "active": false},
      {"id": 41, "x": 79239, "y": -1427, "active": false},
      {"id": 42, "x": 82149, "y": -1592, "active": false},
      {"id": 43, "x": 82309, "y": -1592, "active": false},
      {"id": 44, "x": 83244, "y": -1592, "active": false},
      {"id": 45, "x": 84699, "y": -1727, "active": false},
      {"id": 46, "x": 89314, "y": -1977, "active": false},
      {"id": 47, "x": 90666, "y": -2037, "active": false}
    ];

    this.goal = {"x": 92016, "y": -2177, "w": 62, "h": 120};

    this.hints = [
      {"x": 240, "y": 445, "key": "A · D", "label": "0.6s KOŞ → 4 AYAK"},
      {"x": 690, "y": 445, "key": "SPACE × 2", "label": "ZIPLA · ÇİFT ZIPLA"},
      {"x": 1230, "y": 410, "key": "SOL TIK / W+TIK", "label": "3'LÜ KOMBO · YUKARI KES"},
      {"x": 2620, "y": 355, "key": "SHIFT", "label": "YATAY ATILMA · HIZ ZİNCİRİ"},
      {"x": 4805, "y": 255, "key": "E BASILI TUT → BIRAK", "label": "BASH · FIRLA", "skill": "bash"},
      {"x": 11350, "y": 210, "key": "HAVADA SOL TIK / S+TIK", "label": "POGO SEK · HAK YENİLE", "skill": "pogo"},
      {"x": 16175, "y": -225, "key": "SPOR / HAVA AKIMI", "label": "YÜKSEĞE FIRLA", "skill": "spore"},
      {"x": 20875, "y": -15, "key": "DUVAR + SPACE", "label": "PENÇE TIRMANIŞI"},
      {"x": 40797, "y": -435, "key": "SAĞ TIK / SOL TIK BASILI", "label": "GREAT SLASH · KASIRGA", "skill": "heavy"},
      {"x": 48602, "y": -435, "key": "ALEV ÇEKİRDEĞİ", "label": "DOKUN · KATON & KANATLAR"},
      {"x": 49242, "y": -395, "key": "SPACE / W BASILI", "label": "ALEV KANATLARI · UÇ"},
      {"x": 49722, "y": -505, "key": "SAĞ TIK BASILI (ALEV)", "label": "KATON ATEŞ TOPU · KÜL MÜHRÜ"},
      {"x": 67128, "y": -270, "key": "W + SAĞ TIK · KANAT", "label": "YUKARI KATON · ALEV BACASI"},
      {"x": 90996, "y": -2139, "key": "ZİRVE BEKÇİSİ", "label": "KATON & KESİKLERLE YEN"}
    ];

    if (musical) window.Game.BeatCourse.build(this);
    this.platforms = [];
    this.crystals = [];
    this.pogoOrbs = [];
    this.spores = [];
    this.orbs = [];
    this.elementCores = [];
    this.checkpoints = [];
    this._bucketSize = 512;
    this._platformBuckets = Object.create(null);
    this._queryScratch = [];
    this._queryStamp = 0;
    this.totalCrystals = this.crystalDefs.length;
    this.crystalsBroken = 0;
    this.reset();
    this.acidPools = this.score ? this.score.pools : makePools(this.platforms);
  }

  Level.prototype.getBiomeIndex = function (x) {
    for (var i = this.biomes.length - 1; i >= 0; i--) {
      if (x >= this.biomes[i].startX) return i;
    }
    return 0;
  };

  Level.prototype.getPaletteIndex = function (x) {
    var idx = this.getBiomeIndex(x);
    return this.biomes[idx] ? this.biomes[idx].palette : 0;
  };

  function makePools(platforms) {
    var banks = platforms.filter(function (p) {
      return p.h >= 200 && p.w >= 200 && !p.crumble;
    }).sort(function (a, b) { return a.x - b.x; });
    var last = banks[0];
    var pools = [{ left: -Infinity, right: last.x, y: last.y + 200 }];
    for (var i = 1; i < banks.length; i++) {
      var bank = banks[i], edge = last.x + last.w;
      if (bank.x > edge) {
        // Keep both cliff faces solid down to the water on steep descents.
        var y = Math.min(Math.max(last.y, bank.y) + 200,
          last.y + last.h - 12, bank.y + bank.h - 12);
        pools.push({ left: edge, right: bank.x, y: y });
      }
      if (bank.x + bank.w > edge) last = bank;
    }
    pools.push({ left: last.x + last.w, right: Infinity, y: last.y + 200 });
    return pools;
  }

  Level.prototype.acidContact = function (player) {
    var left = player.x + 3, right = player.x + player.w - 3;
    for (var i = 0; i < this.acidPools.length; i++) {
      var pool = this.acidPools[i];
      if (right <= pool.left) break;
      if (left < pool.right && player.y + player.h >= pool.y) return pool;
    }
    return null;
  };

  Level.prototype._buildSpatialIndex = function () {
    var buckets = Object.create(null);
    var bs = this._bucketSize;
    for (var i = 0; i < this.platforms.length; i++) {
      var p = this.platforms[i];
      p._qStamp = 0;
      var b0 = Math.floor(p.x / bs);
      var b1 = Math.floor((p.x + p.w) / bs);
      for (var b = b0; b <= b1; b++) {
        var arr = buckets[b];
        if (!arr) arr = buckets[b] = [];
        arr.push(p);
      }
    }
    this._platformBuckets = buckets;
  };

  Level.prototype.getNearbyPlatforms = function (minX, maxX) {
    var bs = this._bucketSize;
    var b0 = Math.floor(minX / bs);
    var b1 = Math.floor(maxX / bs);
    var out = this._queryScratch;
    out.length = 0;
    var stamp = ++this._queryStamp;
    var buckets = this._platformBuckets;
    for (var b = b0; b <= b1; b++) {
      var arr = buckets[b];
      if (!arr) continue;
      for (var i = 0; i < arr.length; i++) {
        var p = arr[i];
        if (p._qStamp !== stamp) {
          p._qStamp = stamp;
          out.push(p);
        }
      }
    }
    return out;
  };

  Level.prototype.reset = function () {
    var i;
    this.platforms = [];
    for (i = 0; i < this.platformDefs.length; i++) {
      var d = this.platformDefs[i];
      this.platforms.push({
        x: d.x,
        y: d.y,
        w: d.w,
        h: d.h,
        runway: !!this.score,
        crumble: !!d.crumble,
        solid: true,
        crumbleState: 'intact',
        crumbleTimer: 0,
        shakeX: 0,
        shakeY: 0,
        _qStamp: 0
      });
    }
    this._buildSpatialIndex();

    this.crystals = [];
    for (i = 0; i < this.crystalDefs.length; i++) {
      var cd = this.crystalDefs[i];
      this.crystals.push({
        id: i,
        x: cd.x,
        y: cd.y,
        w: cd.w,
        h: cd.h,
        kind: cd.kind,
        hp: typeof cd.hp === 'number' ? cd.hp : 1,
        maxHp: typeof cd.hp === 'number' ? cd.hp : 1,
        beatTick: cd.beatTick,
        zone: cd.zone,
        palette: cd.palette,
        step: cd.step,
        lockedBy: typeof cd.lockedBy === 'number' ? cd.lockedBy : -1,
        solid: true,
        broken: false,
        deflectTimer: 0,
        lastHitAttackId: -1,
        lastHitPulse: -1,
        phase: i * 1.15
      });
    }
    this.totalCrystals = this.crystalDefs.length;
    this.crystalsBroken = 0;

    this.pogoOrbs = [];
    for (i = 0; i < this.pogoOrbDefs.length; i++) {
      var po = this.pogoOrbDefs[i];
      this.pogoOrbs.push({
        id: i,
        x: po.x,
        y: po.y,
        radius: po.isBeatDrum ? 26 : 22,
        isBeatDrum: !!po.isBeatDrum,
        beatTick: po.beatTick,
        zone: po.zone,
        palette: po.palette,
        step: po.step,
        state: 'ready',
        timer: 0,
        pulse: 0,
        phase: i * 1.3
      });
    }

    this.spores = [];
    for (i = 0; i < this.sporeDefs.length; i++) {
      var sp = this.sporeDefs[i];
      this.spores.push({ x: sp.x, y: sp.y, radius: sp.radius, cooldown: 0, squash: 0, phase: i * 1.5 });
    }
    this.orbs = [];
    for (i = 0; i < this.orbDefs.length; i++) {
      var orb = this.orbDefs[i];
      this.orbs.push({
        id: i, x: orb.x, y: orb.y, homeX: orb.x, homeY: orb.y,
        radius: 18, isBeatOrb: !!orb.isBeatOrb, beatTick: orb.beatTick,
        zone: orb.zone, palette: orb.palette, step: orb.step,
        state: 'ready', timer: 0, vx: 0, vy: 0, phase: i * 1.5
      });
    }
    this.secrets = this.secretDefs.map(function (point) {
      return { x: point.x, y: point.y, found: false };
    });
    this.elementCores = this.elementCoreDefs.map(function (core, idx) {
      return {
        id: idx, x: core.x, y: core.y, element: core.element,
        radius: 20, state: 'ready', timer: 0, phase: idx * 1.7
      };
    });
    this.resetEncounters();
    if (this.score && window.Game.BeatCourse && window.Game.BeatCourse.resetEntities) {
      window.Game.BeatCourse.resetEntities(this);
    }
    this.learnedHints = {};
    for (i = 0; i < this.hints.length; i++) this.hints[i].opacity = 1;

    this.checkpoints = [];
    for (i = 0; i < this.checkpointDefs.length; i++) {
      var cp = this.checkpointDefs[i];
      this.checkpoints.push({
        tick: cp.tick,
        id: cp.id,
        x: cp.x,
        y: cp.y,
        active: cp.active,
        pulse: 0
      });
    }

    this.activeCheckpoint = { id: 0, x: this.spawn.x, y: this.spawn.y };
  };

  Level.prototype.resetOrbs = function () {
    var i;
    for (i = 0; i < this.orbs.length; i++) {
      var orb = this.orbs[i];
      orb.x = orb.homeX;
      orb.y = orb.homeY;
      orb.vx = orb.vy = orb.timer = 0;
      orb.state = 'ready';
    }
    for (i = 0; i < this.spores.length; i++) {
      this.spores[i].cooldown = 0;
      this.spores[i].squash = 0;
    }
    for (i = 0; i < this.pogoOrbs.length; i++) {
      var po = this.pogoOrbs[i];
      po.state = 'ready';
      po.timer = 0;
      po.pulse = 0;
    }
    for (i = 0; i < this.platforms.length; i++) {
      var p = this.platforms[i];
      if (p.crumble) {
        p.solid = true;
        p.crumbleState = 'intact';
        p.crumbleTimer = 0;
        p.shakeX = 0;
        p.shakeY = 0;
      }
    }
  };

  Level.prototype.cutHitsCircle = cutHitsCircle;

  Level.prototype.checkAttackHits = function (player, camera, particles, callbacks) {
    var atk = player.activeAttack;
    if (!atk) return;

    var i;
    var span = atk.halfSpan || 0;
    var spanY = atk.halfSpanY || 0;
    for (i = 0; i < this.crystals.length; i++) {
      var cr = this.crystals[i];
      if (cr.broken) continue;
      if (Math.abs(cr.x + cr.w * 0.5 - atk.cx) > cr.w + span + atk.radius + 80) continue;
      if (!circleIntersectsRect(atk.cx, atk.cy, atk.radius, cr.x - span, cr.y - spanY, cr.w + 2 * span, cr.h + 2 * spanY)) continue;
      if (cr.lastHitAttackId === atk.id && cr.lastHitPulse === player.attackHitPulse) continue;

      cr.lastHitAttackId = atk.id;
      cr.lastHitPulse = player.attackHitPulse;

      var cx = cr.x + cr.w * 0.5;
      var cy = cr.y + cr.h * 0.5;

      // Mini-boss locked gate deflects until its guardian is defeated
      if (cr.lockedBy >= 0 && this.enemies && this.enemies[cr.lockedBy] && this.enemies[cr.lockedBy].hp > 0) {
        cr.deflectTimer = 0.30;
        player.vx = -atk.dir * 185;
        if (particles) particles.spawnCutSparks(cx - atk.dir * 14, atk.cy, -atk.dir, 0, false);
        if (camera) camera.shake(2.2, 0.07);
        if (callbacks && callbacks.onSealDeflect) callbacks.onSealDeflect();
        continue;
      }

      if (atk.type === 'heavy' || atk.type === 'spin') {
        this.learnedHints[atk.kind] = true;
      }
      if (cr.kind === 'beatSeal') {
        // Grand Rhythm Chord Seal: 1-hit shatter on DashStrike/Spin/Heavy, or 2 rhythmic light hits (never knocks player back!)
        var powerBreak = atk.type === 'heavy' || atk.type === 'spin' || atk.kind === 'dashStrike';
        cr.hp = powerBreak ? 0 : Math.max(0, (cr.hp || 1) - 1);
        if (cr.hp <= 0) {
          cr.broken = true;
          cr.solid = false;
          this.crystalsBroken++;
          if (particles) {
            particles.spawnRing(cx, cy, 12, 92, 0.36, '#ffe27a', 3.4);
            particles.spawnBurst(cx, cy, 22, 120, 360, '#8cf8ff', 2.0, 4.4, 0.22, 0.48);
          }
          if (camera) camera.shake(5.2, 0.14);
          player.onAttackHit(cr, 'heavy', camera, particles, callbacks);
          if (callbacks && callbacks.onBeatSealHit) callbacks.onBeatSealHit(cr, true);
          else if (callbacks && callbacks.onCrystalBreak) callbacks.onCrystalBreak(true);
        } else {
          cr.deflectTimer = 0.24;
          if (particles) {
            particles.spawnRing(cx, cy, 8, 52, 0.24, '#ffd2a1', 2.4);
            particles.spawnBurst(cx, cy, 10, 80, 220, '#fff0a8', 1.6, 3.2, 0.16, 0.32);
          }
          if (camera) camera.shake(2.6, 0.08);
          player.onAttackHit(cr, 'light', camera, particles, callbacks);
          if (callbacks && callbacks.onBeatSealHit) callbacks.onBeatSealHit(cr, false);
        }
      } else if (cr.kind === 'ash') {
        if (player.element === 'fire') {
          cr.broken = true;
          cr.solid = false;
          this.crystalsBroken++;
          if (particles) {
            particles.spawnRing(cx, cy, 10, 74, 0.32, '#ff8a2b', 3.0);
            particles.spawnBurst(cx, cy, 18, 110, 320, '#ffd166', 2.0, 4.2, 0.2, 0.45);
          }
          player.onAttackHit(cr, 'heavy', camera, particles, callbacks);
          if (callbacks && callbacks.onCrystalBreak) callbacks.onCrystalBreak(true);
        } else {
          cr.deflectTimer = 0.30;
          player.vx = -atk.dir * 185;
          if (particles) particles.spawnCutSparks(cx - atk.dir * 14, atk.cy, -atk.dir, 0, false);
          if (camera) camera.shake(2.2, 0.07);
          if (callbacks && callbacks.onSealDeflect) callbacks.onSealDeflect();
        }
      } else {
        if (atk.type === 'heavy' || atk.type === 'spin') {
          cr.broken = true;
          cr.solid = false;
          this.crystalsBroken++;
          player.onAttackHit(cr, 'heavy', camera, particles, callbacks);
          if (callbacks && callbacks.onCrystalBreak) callbacks.onCrystalBreak(true);
        } else {
          cr.deflectTimer = 0.30;
          player.vx = -atk.dir * 185;
          if (particles) particles.spawnCutSparks(cx - atk.dir * 14, atk.cy, -atk.dir, 0, false);
          if (camera) camera.shake(2.2, 0.07);
          if (callbacks && callbacks.onSealDeflect) callbacks.onSealDeflect();
        }
      }
    }

    // Musical Beat Course interactive targets (beatTarget & beatStack) — hittable by ANY slash!
    if (this.score) {
      var targets = this.score.beatTargets;
      if (targets) {
        for (i = 0; i < targets.length; i++) {
          var bt = targets[i];
          if (bt.broken) continue;
          if (Math.abs(bt.x - atk.cx) > span + atk.radius + bt.radius + 40) continue;
          if (bt.lastHitAttackId === atk.id && bt.lastHitPulse === player.attackHitPulse) continue;
          if (!cutHitsCircle(atk, bt.x, bt.y, bt.radius + 10)) continue;
          bt.lastHitAttackId = atk.id;
          bt.lastHitPulse = player.attackHitPulse;
          bt.broken = true;
          if (particles) {
            particles.spawnRing(bt.x, bt.y, 8, 62, 0.28, '#8cf8ff', 2.8);
            particles.spawnBurst(bt.x, bt.y, 14, 90, 280, '#ffe27a', 1.8, 3.6, 0.18, 0.38);
          }
          player.onAttackHit({ cx: bt.x, cy: bt.y }, atk.type, camera, particles, callbacks);
          if (callbacks && callbacks.onBeatTargetHit) callbacks.onBeatTargetHit(bt);
        }
      }

      var stacks = this.score.beatStacks;
      if (stacks) {
        for (i = 0; i < stacks.length; i++) {
          var st = stacks[i];
          for (var ti = 0; ti < st.tiers.length; ti++) {
            var tier = st.tiers[ti];
            if (tier.broken) continue;
            if (Math.abs(tier.x - atk.cx) > span + atk.radius + tier.radius + 45) continue;
            if (tier.lastHitAttackId === atk.id && tier.lastHitPulse === player.attackHitPulse) continue;
            if (!cutHitsCircle(atk, tier.x, tier.y, tier.radius + 12)) continue;
            tier.lastHitAttackId = atk.id;
            tier.lastHitPulse = player.attackHitPulse;
            tier.broken = true;
            if (particles) {
              var col = tier.finalTier ? '#ffe27a' : '#ff9ce3';
              particles.spawnRing(tier.x, tier.y, 10, tier.finalTier ? 88 : 58, 0.32, col, tier.finalTier ? 3.4 : 2.5);
              particles.spawnBurst(tier.x, tier.y, tier.finalTier ? 22 : 12, 100, 320, col, 1.8, 4.0, 0.18, 0.42);
            }
            player.onAttackHit({ cx: tier.x, cy: tier.y }, tier.finalTier ? 'heavy' : atk.type, camera, particles, callbacks);
            if (callbacks && callbacks.onBeatStackHit) callbacks.onBeatStackHit(st, tier);
            break; // One tier per swing for crisp BA-BA-BAAA cadence!
          }
        }
      }
    }

    var auto = player.autoPogo && atk.kind === 'air' && !player.onGround;
    var downHeavy = atk.kind === 'heavy' && atk.aimY > 0 && !player.onGround;
    if (!auto && !downHeavy && atk.type !== 'pogo') return;
    var center = player.getCenter();
    for (i = 0; i < this.pogoOrbs.length; i++) {
      var po = this.pogoOrbs[i];
      if (po.state !== 'ready') continue;
      if (Math.abs(po.x - center.x) > 220) continue;
      var hit = cutHitsCircle(atk, po.x, po.y, po.radius + 14);
      if (auto && !hit) {
        hit = Math.hypot(center.x - po.x, center.y + 28 - po.y) <= atk.radius + po.radius + 14;
      }
      if (!hit && Math.hypot(center.x - po.x, player.y + player.h - po.y) > po.radius + 26) continue;
      player.autoPogo = false;
      po.state = 'recharging';
      po.timer = 0;
      po.pulse = 1.0;
      if (particles) particles.spawnBubblePop(po.x, po.y, po.isBeatDrum ? '#ffe27a' : '#7cfaff');
      player.onAttackHit(po, 'pogo', camera, particles, callbacks);
      if (callbacks && callbacks.onPogoOrb) callbacks.onPogoOrb(po);
      break;
    }
  };

  Level.prototype.checkElementCores = function (player, camera, particles, callbacks) {
    if (!this.elementCores || !this.elementCores.length) return;
    var c = player.getCenter();
    for (var i = 0; i < this.elementCores.length; i++) {
      var core = this.elementCores[i];
      if (core.state !== 'ready' || player.element === core.element) continue;
      if (Math.hypot(c.x - core.x, c.y - core.y) <= core.radius + 16) {
        core.state = 'recharging';
        core.timer = 0;
        player.setElement(core.element);
        if (particles) {
          var isFire = core.element === 'fire';
          particles.spawnRing(core.x, core.y, 10, 96, 0.38, isFire ? '#ff8a2b' : '#7cfaff', 3.4);
          particles.spawnRing(core.x, core.y, 6, 58, 0.26, isFire ? '#fff6d6' : '#ffffff', 2.2);
          particles.spawnBurst(core.x, core.y, 24, 90, 320, isFire ? '#ffd166' : '#9ff6ff', 2.0, 4.5, 0.24, 0.52);
          if (isFire) {
            particles.spawnBurst(core.x, core.y, 14, 140, 360, '#ff4818', 2.2, 4.2, 0.2, 0.44);
          }
        }
        if (camera) camera.shake(5.2, 0.16);
        if (callbacks && callbacks.onHitstop) callbacks.onHitstop(0.055);
        if (callbacks && callbacks.onElementAbsorb) callbacks.onElementAbsorb(core.element);
      }
    }
  };

  Level.prototype.update = function (dt, time, particles, callbacks, player) {
    var cfg = window.Game.Config;
    var i;
    var px = player ? player.x : null;

    for (i = 0; i < this.crystals.length; i++) {
      var cr = this.crystals[i];
      if (cr.deflectTimer > 0) cr.deflectTimer = Math.max(0, cr.deflectTimer - dt);
    }

    for (i = 0; i < this.pogoOrbs.length; i++) {
      var po = this.pogoOrbs[i];
      if (po.pulse > 0) po.pulse = Math.max(0, po.pulse - dt * 3.0);
      if (po.state === 'recharging') {
        po.timer += dt;
        if (po.timer >= 0.55) {
          po.state = 'ready';
          po.timer = 0;
          if (particles && (px === null || Math.abs(po.x - px) < 900)) {
            particles.spawnRing(po.x, po.y, 6, 36, 0.24, '#68ffde', 2.0);
          }
        }
      }
    }

    for (i = 0; i < this.checkpoints.length; i++) {
      if (this.checkpoints[i].pulse > 0) {
        this.checkpoints[i].pulse = Math.max(0, this.checkpoints[i].pulse - dt * 2.2);
      }
    }

    for (i = 0; i < this.hints.length; i++) {
      var hint = this.hints[i];
      if (hint.skill && this.learnedHints[hint.skill]) hint.opacity = Math.max(0, hint.opacity - dt * 1.8);
    }

    for (i = 0; i < this.spores.length; i++) {
      var sp = this.spores[i];
      if (sp.cooldown > 0) sp.cooldown = Math.max(0, sp.cooldown - dt);
      if (sp.squash > 0) sp.squash = Math.max(0, sp.squash - dt * 5);
    }

    for (i = 0; i < this.elementCores.length; i++) {
      var ec = this.elementCores[i];
      if (ec.state === 'recharging') {
        ec.timer += dt;
        if (ec.timer >= 2.2) {
          ec.state = 'ready';
          ec.timer = 0;
        }
      }
    }

    for (i = 0; i < this.orbs.length; i++) {
      var orb = this.orbs[i];
      if (orb.state === 'ready') continue;
      orb.timer += dt;
      if (orb.state === 'recoil') {
        orb.x += orb.vx * dt;
        orb.y += orb.vy * dt;
        if (orb.timer >= 0.24) {
          orb.state = 'cooldown';
          orb.timer = 0;
        }
      } else if (orb.timer >= cfg.BASH_ORB_RESPAWN_TIME) {
        orb.x = orb.homeX;
        orb.y = orb.homeY;
        orb.state = 'ready';
        orb.timer = 0;
      }
    }

    for (i = 0; i < this.platforms.length; i++) {
      var p = this.platforms[i];
      if (!p.crumble || p.crumbleState === 'intact') continue;
      if (p.crumbleState === 'shaking') {
        p.crumbleTimer += dt;
        p.shakeX = Math.sin(time * 90) * 2.5;
        p.shakeY = Math.cos(time * 75) * 1.5;
        if (p.crumbleTimer >= cfg.CRUMBLE_SHAKE_TIME) {
          p.crumbleState = 'broken';
          p.crumbleTimer = 0;
          p.solid = false;
          p.shakeX = p.shakeY = 0;
          if (callbacks && callbacks.onCrumbleBreak) callbacks.onCrumbleBreak();
        }
      } else if (p.crumbleState === 'broken') {
        p.crumbleTimer += dt;
        var occupied = player && player.x < p.x + p.w && player.x + player.w > p.x &&
          player.y < p.y + p.h && player.y + player.h > p.y;
        if (p.crumbleTimer >= cfg.CRUMBLE_RESPAWN_TIME && !occupied) {
          p.crumbleState = 'intact';
          p.crumbleTimer = 0;
          p.solid = true;
        }
      }
    }
  };

  window.Game.Level = Level;
})();
