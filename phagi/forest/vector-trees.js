/* Drawings use the same local ground plane in the grove, the catalog and the plant card. */
window.PhagiVectorTrees = (() => {
  'use strict';

  const kinds = ['birch', 'pine', 'spruce', 'fir', 'sprout', 'oak', 'rowan', 'flowers'];
  const frame = '-80 -178 160 186';
  let serial = 0;
  let drawings;

  function random(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  const n = value => String(Math.round(value * 10) / 10);
  const point = (x, y) => n(x) + ' ' + n(y);
  const pick = (items, rand) => items[Math.floor(rand() * items.length)];
  const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
  const color = (name, stops, x2 = '100%', y2 = '35%') =>
    '<linearGradient id="$-' + name + '" x1="0%" y1="0%" x2="' + x2 + '" y2="' + y2 + '">' +
    stops.map(([offset, shade]) => '<stop offset="' + offset + '" stop-color="' + shade + '"/>').join('') +
    '</linearGradient>';
  const stroke = (path, shade, width, opacity = 1) =>
    '<path d="' + path + '" fill="none" stroke="' + shade + '" stroke-width="' + n(width) +
    '" stroke-linecap="round" stroke-linejoin="round"' + (opacity < 1 ? ' opacity="' + opacity + '"' : '') + '/>';
  const fill = (path, shade, opacity = 1) =>
    '<path d="' + path + '" fill="' + shade + '"' + (opacity < 1 ? ' opacity="' + opacity + '"' : '') + '/>';
  const tone = name => 'url(#$-' + name + ')';

  function ellipse(x, y, rx, ry) {
    return 'M' + point(x - rx, y) + 'a' + point(rx, ry) + ' 0 1 0 ' + point(rx * 2, 0) +
      'a' + point(rx, ry) + ' 0 1 0 ' + point(-rx * 2, 0) + 'z';
  }

  function leaf(x, y, width, height) {
    return 'M' + point(x-width,y) + 'q' + point(width*.84,-height*2) + ' ' + point(width*2,-height*.25) +
      'q' + point(-width*.73,height*2.08) + ' ' + point(-width*2,height*.25) + 'z';
  }

  // Closed, uneven contour with softly joined tips.
  function lobe(x, y, width, height, count, rand) {
    const points = Array.from({length:count}, (_, index) => {
      const angle = index * Math.PI * 2 / count;
      const edge = .79 + rand() * .28;
      return [x + width * Math.cos(angle) * edge, y + height * Math.sin(angle) * edge];
    });
    let path = 'M' + point((points[0][0] + points.at(-1)[0]) / 2, (points[0][1] + points.at(-1)[1]) / 2);
    for (let i = 0; i < count; i++) {
      const [x0, y0] = points[i];
      const [x1, y1] = points[(i + 1) % count];
      path += 'Q' + point(x0, y0) + ' ' + point((x0 + x1) / 2, (y0 + y1) / 2);
    }
    return path + 'z';
  }

  function marks(colors) {
    const shapes = colors.map(() => '');
    return {
      add(index, shape) { shapes[index] += shape; },
      fill(opacity = 1) { return colors.map((shade, i) => shapes[i] ? fill(shapes[i], shade, opacity) : '').join(''); },
      stroke(width, opacity = 1) { return colors.map((shade, i) => shapes[i] ? stroke(shapes[i], shade, width, opacity) : '').join(''); }
    };
  }

  function twig(a, bend, b, shade, width, lineShade) {
    const path = 'M' + point(...a) + 'Q' + point(...bend) + ' ' + point(...b);
    return stroke(path, shade, width) + (lineShade ? stroke(path, lineShade, width * .32, .78) : '');
  }

  function crown(clusters, palette, key, rng, pine = false) {
    const dots = marks(palette);
    const detail = marks(palette.slice(2));
    let forms = '';
    for (const [x, y, rx, ry, light] of clusters) {
      forms += fill(lobe(x, y, rx, ry, pine ? 26 : 20, rng), tone(key), .97);
      forms += fill(lobe(x - rx * .19, y - ry * .28, rx * .82, ry * .62, 18, rng), palette[light ? 2 : 1], .61);
      for (let i = 0; i < Math.round(12 + rx * 1.77); i++) {
        const a = rng() * Math.PI * 2;
        const radius = Math.sqrt(rng()) * 1.05;
        const px = x + Math.cos(a) * rx * radius;
        const py = y + Math.sin(a) * ry * radius;
        const weight = clamp(Math.floor((.64 - .2 * Math.sin(a) - .12 * Math.cos(a) + rng() * .48 + (light ? .1 : -.02)) * 4.8), 0, palette.length - 1);
        const w = .72 + rng() * (pine ? 2.3 : 1.9);
        const h = (pine ? .58 : .76) + rng() * 1.53;
        dots.add(weight, leaf(px, py, w, h));
        if (i % 3 === 0 && weight >= 2) {
          const dy = pine ? -.15 : 1;
          detail.add(weight - 2, 'M' + point(px - w * .55, py) + 'l' + point(w, dy));
        }
      }
    }
    return forms + dots.fill(.82) + detail.stroke(.55, .82);
  }

  function pine() {
    const rng = random(9471);
    const branches = [
      {a:[0,-79], b:[-45,-100], c:[-22,-86], lobes:[[-48,-105,16,6,0],[-34,-110,22,9,1],[-21,-106,19,7,0]]},
      {a:[1,-86], b:[38,-112], c:[21,-91], lobes:[[32,-113,23,9,0],[52,-106,16,7,1],[62,-102,11,5,0]]},
      {a:[2,-99], b:[-56,-121], c:[-28,-118], lobes:[[-57,-125,16,8,1],[-38,-128,24,10,1],[-18,-119,16,7,0]]},
      {a:[4,-112], b:[46,-133], c:[21,-128], lobes:[[34,-138,23,9,1],[51,-132,18,8,0],[57,-126,11,6,0]]},
      {a:[1,-125], b:[-39,-146], c:[-27,-130], lobes:[[-37,-150,22,8,0],[-23,-154,21,9,1],[-13,-144,14,7,1]]},
      {a:[4,-142], b:[35,-153], c:[15,-152], lobes:[[32,-157,16,8,0],[16,-160,25,11,1],[1,-154,17,9,1]]},
      {a:[1,-150], b:[-12,-160], c:[-3,-158], lobes:[[-13,-162,19,8,1],[0,-165,20,7,1],[19,-163,14,6,1]]}
    ];
    const palette = ['#344022','#4e5628','#68723b','#899447','#a7aa5d'];
    let art = color('pine-bark', [[0,'#885236'],[.24,'#ad704a'],[.49,'#875137'],[.72,'#573723'],[1,'#392b1e']]) +
      color('pine-needles', [[0,'#8e9552'],[.24,'#677240'],[.57,'#485a31'],[.83,'#303d21'],[1,'#253423']], '18%', '100%');
    const bark = marks(['#4a2d21','#70452e','#d9a276','#c08351']);
    art += fill('M-8 1Q-5-3-5-17C-6-44-4-65-5-84C-4-107 4-122-1-146L-5-166L-1-163C2-146 9-137 6-115C2-92 5-66 3-44Q2-9 5 1L0 0L-3 2z', tone('pine-bark'));
    art += fill('M-4-4C-2-22-3-53-1-77S0-119 3-133C4-114-2-92-2-70L-3-7z', '#c08458', .66);
    for (let i = 0; i < 80; i++) {
      const y = -3 - rng() * 145;
      const x = (rng() - .56) * (8 - (-y / 100) * 2);
      const long = .6 + rng() * 4;
      bark.add(i % 4, 'M' + point(x, y) + 'q' + point(-.8 + rng(), -long / 2) + ' ' + point(.8, -long));
    }
    art += bark.stroke(.66, .72);
    art += twig([-1,-53],[-13,-60],[-27,-75],'#593c26',3,'#b67c53');
    art += twig([-10,-60],[-25,-61],[-34,-65],'#755337',1.25,'#c28d62');
    art += twig([1,-61],[12,-78],[23,-80],'#6c4228',2,'#ac754e');
    art += twig([-1,-42],[8,-49],[9,-57],'#543b28',1.35);
    branches.forEach(({a,b,c,lobes}, i) => {
      art += twig(a,c,b,'#483022',4 - i * .29,'#c68558');
      const sign = Math.sign(b[0]);
      const origin = [(c[0]+b[0])/2,(c[1]+b[1])/2];
      art += twig(origin,[origin[0]+sign*7,origin[1]-1],[b[0]+sign*8,b[1]-8],'#6d4830',1.4,'#a57144');
      art += crown(lobes,palette,'pine-needles',rng,true);
    });
    return art;
  }

  function conifer(fir) {
    const rng = random(fir ? 825382 : 3176);
    const id = fir ? 'fir' : 'spruce';
    const palette = fir
      ? ['#12291e','#244431','#395942','#5a7750','#789261','#a2ac71']
      : ['#122622','#244136','#37564a','#4d6960','#6e8671','#8d9c7d'];
    let art = color(id + '-bark', [[0,'#866849'],[.36,'#a17a4f'],[.6,'#665039'],[1,'#3b3024']]) +
      color(id + '-arms', [[0,palette[4]],[.32,palette[3]],[.66,palette[1]],[1,palette[0]]], '42%', '100%');
    const marksOnBark = marks(['#ad875b','#4a3828']);
    art += fill('M-6 2Q-3-8-4-43L-2-160L1-167L2-143L3-33Q3-7 6 1L0 0z',tone(id+'-bark'));
    for (let i = 0; i < 28; i++) {
      const x = (rng()-.5)*8, y = -2-rng()*70;
      marksOnBark.add(i%2, 'M' + point(x,y) + 'l' + point(.3,-1-rng()*4));
    }
    art += marksOnBark.stroke(.55,.65);
    const tiers = fir ? 12 : 16;
    const needles = marks(palette);
    const buds = marks(['#c6a579','#e0c49a']);
    for (let level = 0; level < tiers; level++) {
      const fraction = level / tiers;
      const base = (fir ? -30 : -25) - fraction * 136;
      const spread = (fir ? 56 : 49) * Math.pow(1 - fraction, fir ? .78 : .92);
      const arms = [];
      for (let j = 0; j < 5; j++) {
        const offset = (j - 2) * (fir ? .51 : .47);
        const direction = offset === 0 ? (level % 2 ? -.15 : .15) : offset;
        const depth = 1 - Math.abs(direction);
        const angle = rng() * .25;
        arms.push({
          x: direction * spread * (.89 + rng() * .2),
          y: base + (fir ? 2.2 : 4.2) + depth * 8 + rng() * 5 + offset * angle,
          width: (7 + depth * 4) * Math.pow(1 - fraction, .42),
          lit: direction < .15 || (level+j) % 4 === 0
        });
      }
      arms.sort((a,b) => a.y - b.y);
      let branchForms = '';
      const sprays = marks(palette);
      for (const arm of arms) {
        const dx = arm.x, dy = arm.y - base, width = arm.width;
        const length = Math.hypot(dx, dy);
        const along = (t, side = 0) => [
          dx*t - dy/length*side,
          base + dy*t + dx/length*side
        ];
        art += twig([0,base],along(.44,1),[dx,arm.y],palette[0],Math.max(.7,width*.17));
        const shape = 'M' + point(...along(0)) + 'C' + point(...along(.29,-width*1.15)) + ' ' + point(...along(.72,-width*.88)) +
          ' ' + point(...along(.99,-width*.13)) + 'Q' + point(...along(1.11,0)) + ' ' + point(...along(.93,width*.14)) +
          'C' + point(...along(.74,width*.93)) + ' ' + point(...along(.29,width*.87)) + ' ' + point(...along(0)) + 'z';
        branchForms += shape;
        for (let t = .26; t < .99; t += .16 + rng() * .065) {
          const [sx,sy] = along(t);
          const fan = width * (1.13-t*.75);
          for (const side of [-1,1]) {
            const [tx0,ty0] = along(t+.16+rng()*.09,side*fan);
            const tx = tx0 + rng()*1.4, ty = ty0 + (fir ? -1.5 : 2.4);
            const [mx,my] = along(t+.09,side*fan*.58);
            const tip = 'M' + point(sx,sy) + 'Q' + point(mx-1,my+2) + ' ' + point(tx,ty) +
              'Q' + point(mx+2,my-1) + ' ' + point(sx+.6,sy-2) + 'z';
            sprays.add(arm.lit ? (rng()<.44 ? 4 : 3) : (rng()<.58 ? 2 : 3),tip);
          }
        }
        for (let i = 0; i < (fir ? 12 : 14); i++) {
          const t = rng()*.79 + .18;
          const side = (rng()-.5)*width*(1.55-t*.73);
          const [x,y] = along(t,side);
          const [x1,y1] = along(t+.06+rng()*.047,side+(side>0 ? 1 : -1)*(1+rng()*1.6));
          const toneIndex = arm.lit ? pick([2,3,3,4,4,5],rng) : pick([1,1,2,2,3,4],rng);
          needles.add(toneIndex,'M' + point(x,y) + 'L' + point(x1,y1 + (fir ? -.7 : .7)));
        }
        if (fir && level > 5 && level < 9 && rng() < .48) {
          const x = dx * .5, y = arm.y - 6;
          buds.add(0, ellipse(x,y,1.3,3.8));
          buds.add(1, ellipse(x-.45,y-1.6,.6,1.4));
        }
      }
      art += fill(branchForms,tone(id+'-arms'),.96) + sprays.fill(.9);
    }
    art += fill('M-1-145Q-4-152 0-160L.5-171Q2-164 4-157L2-146L.5-151z',palette[3]);
    art += needles.stroke(fir ? .74 : .68,.83);
    art += buds.fill(.78);
    return art;
  }

  const canopies = {
    birch: {
      seed: 31943,
      bark: ['#f3e5b3','#e4deba','#a9ae8c','#797e60'],
      twig:'#695b3d',
      twigLight:'#e2dbc0',
      dots:['#384820','#56652d','#74853b','#94a34b','#b2b85b','#d0ca79'],
      light: [[0,'#b4bd6b'],[.32,'#94a154'],[.65,'#667e43'],[1,'#4e6538']],
      trunk:'M-6 2Q-4-4-4-27C-5-46-1-72 0-89Q2-121 2-131L-1-158L1-160L5-143C7-115 4-92 3-76C2-61 1-28 2 0L-1-1z',
      limbs:[
        [[-1,-65],[-10,-91],[-32,-113]],[[0,-82],[17,-104],[43,-113]],
        [[1,-94],[-6,-125],[-41,-144]],[[3,-108],[32,-118],[49,-130]],
        [[3,-123],[16,-143],[31,-157]],[[2,-131],[-15,-142],[-23,-157]],
        [[3,-138],[-1,-151],[6,-166]]
      ],
      clusters:[[-39,-132,23,20,0],[-49,-119,17,19,0],[40,-113,23,17,0],[-27,-153,23,17,1],
        [32,-145,26,16,0],[46,-128,18,18,1],[-8,-116,25,19,0],[14,-120,20,20,1],
        [-13,-142,22,17,0],[16,-147,22,19,1],[5,-160,19,14,1],[-27,-122,16,12,1],
        [45,-112,11,17,0],[-44,-119,11,20,0]]
    },
    oak: {
      seed: 9908,
      bark:['#a68a58','#92754e','#685137','#463825'],
      twig:'#57432c',
      twigLight:'#aa8653',
      dots:['#293c20','#456032','#628041','#819853','#9ba95b','#b1b97b'],
      light:[[0,'#a1aa61'],[.3,'#7f964e'],[.66,'#536e39'],[1,'#364c29']],
      trunk:'M-14 3Q-7-7-8-30L-10-60C-11-89-3-113-4-141L2-143C3-110 8-84 6-63C2-39 3-7 12 0L5-1L1 3L-2-2L-10 3z',
      limbs:[
        [[-4,-52],[-14,-84],[-53,-113]],[[-3,-69],[28,-83],[56,-117]],
        [[1,-90],[21,-117],[48,-138]],[[-5,-94],[-28,-105],[-42,-138]],
        [[2,-103],[-3,-133],[11,-155]]
      ],
      clusters:[[-44,-118,29,25,0],[47,-118,29,23,0],[-24,-139,30,26,1],[34,-138,29,26,0],
        [-5,-150,27,22,1],[15,-132,33,26,0],[-21,-120,30,21,1],[-43,-104,26,16,0],
        [47,-106,28,21,1],[9,-155,22,14,1],[-1,-113,31,16,1]]
    },
    rowan: {
      seed: 1123,
      bark:['#a39573','#948567','#776a51','#4d4a39'],
      twig:'#6a6249',
      twigLight:'#a7976c',
      dots:['#354d2a','#537440','#6e8849','#839652','#a4a75a','#beb773'],
      light:[[0,'#a8b26a'],[.3,'#85954f'],[.65,'#668147'],[1,'#4a633a']],
      trunk:'M-6 1Q-3-7-4-28L-2-81C-4-103 6-124 0-151L2-162L6-139L4-120L1-86L2-47L1-15L4 0z',
      limbs:[
        [[0,-65],[-20,-79],[-40,-112]],[[0,-75],[28,-97],[42,-112]],
        [[-1,-95],[-19,-110],[-32,-136]],[[2,-107],[24,-118],[31,-143]],
        [[1,-125],[-5,-146],[-12,-155]],[[2,-131],[4,-149],[13,-161]]
      ],
      clusters:[[-36,-117,21,20,0],[39,-115,22,17,0],[-26,-138,26,19,1],[24,-141,24,17,0],
        [-2,-153,21,21,1],[9,-164,16,10,1],[-18,-116,18,13,1],[22,-120,19,14,1],[-40,-104,14,13,0]]
    }
  };

  function broadleaf(kind, tree) {
    const rng = random(tree.seed);
    const isBirch = kind === 'birch';
    let markup = color(kind+'-bark', tree.bark.map((shade,i)=>[[0,.3,.58,1][i],shade])) +
      color(kind+'-leaf',tree.light,'42%','100%');
    const back = tree.clusters.filter((_,i)=>i<3);
    const front = tree.clusters.slice(3);
    markup += crown(back,tree.dots,kind+'-leaf',rng);
    markup += fill(tree.trunk,tone(kind+'-bark'));
    const bark = marks(isBirch ? ['#847550','#67644a','#4c4e3b'] : ['#65513a','#a39369','#463d29']);
    for (let i = 0; i < 37; i++) {
      const y = -4 - rng() * 128;
      const wide = isBirch ? 1.15 + rng()*3.8 : 1 + rng()*2.2;
      const x = (rng()-.56)*(isBirch ? 7 : 12) + (isBirch && y<-75 ? 2 : 0);
      if (isBirch) bark.add(i%3, 'M' + point(x,y) + 'l' + point(wide,-.8) + 'l' +
        point(-wide*.16,.7+rng()*1.4) + 'l' + point(-wide*.84,.55) + 'z');
      else bark.add(i%3, 'M'+point(x,y)+'q'+point(-.3,-wide*.65)+' '+point(rng()-.3,-wide*1.8));
    }
    markup += isBirch ? bark.fill(.91) : bark.stroke(1.25,.78);
    for (const [[ax,ay],[cx,cy],[bx,by]] of tree.limbs) {
      const width = (isBirch ? 3.1 : 5.2) + (ay+92)*.03;
      markup += twig([ax,ay],[cx,cy],[bx,by],tree.twig,Math.max(1,width),tree.twigLight);
      for (let i = 0; i < 5; i++) {
        const t = .38 + i * .122;
        const s = 1-t;
        const x = s*s*ax + 2*s*t*cx + t*t*bx;
        const y = s*s*ay + 2*s*t*cy + t*t*by;
        const sign = i%2 ? 1 : -1;
        const tip = [x+sign*(4+rng()*6)+(bx-ax)*.2,y+(isBirch ? 7+rng()*8 : -7-rng()*6)];
        markup += twig([x,y],[x+(tip[0]-x)*.44,y-6],tip,tree.twig,1.02,tree.twigLight);
      }
    }
    markup += crown(front,tree.dots,kind+'-leaf',rng);
    if (kind === 'rowan') {
      const berries = marks(['#843d29','#ba5931','#dc7a45','#e89d59']);
      for (const [x,y,w,h] of front) {
        for (let i = 0; i < 3; i++) {
          const tx=x+(rng()-.5)*w*1.4, ty=y+(rng()-.05)*h*.76;
          for (let j = 0; j < 7; j++) {
            berries.add(j%4,ellipse(tx+(rng()-.5)*7,ty+(rng()-.5)*5,.9+rng()*.55,1.1));
          }
        }
      }
      markup += berries.fill(.94);
    }
    return markup;
  }

  function sprout() {
    const leaves = [
      ['M0-102Q-19-128-60-130Q-67-160-37-155Q-10-152 0-102z','M-2-105Q-23-139-56-142',[-7,-116],-1],
      ['M2-93Q21-123 62-145Q74-115 52-103Q34-92 2-93z','M3-95Q29-112 60-133',[21,-106],1],
      ['M1-121Q-12-132-16-157Q9-176 23-159Q23-140 1-121z','M2-125Q9-141 11-161',[4,-134],1],
      ['M-1-73Q-18-97-45-90Q-47-114-26-111Q-9-107-1-73z','M-2-75Q-16-93-37-96',[-9,-88],-1]
    ];
    let art = color('sprout-stem', [[0,'#a0ae4f'],[.36,'#75873c'],[1,'#384a24']])+
      color('sprout-leaf', [[0,'#ced57d'],[.25,'#a4b65d'],[.56,'#748e42'],[1,'#416331']], '82%', '88%');
    art += fill('M-9 2Q-4-14-6-51C-8-88 5-110-1-146L5-142Q11-118 5-94C1-76 6-27 8 0L0-2z',tone('sprout-stem'));
    art += twig([-2,-1],[-8,-4],[-20,1],'#687749',2.9);
    art += twig([1,-1],[9,-7],[19,-1],'#52653c',2.8);
    for (const [body,vein,[x,y],direction] of leaves) {
      art += fill(body, tone('sprout-leaf'));
      art += stroke(vein,'#d3d589',2.1,.9);
      let branchLines = '';
      for (let i=0;i<5;i++) {
        branchLines += 'M'+point(x+direction*i*5,y-i*3.3)+'l'+point(direction*(2+i),-7-i*.72);
      }
      art += stroke(branchLines,'#cad982',.84,.77);
    }
    return art;
  }

  function flowers() {
    const rng = random(724);
    const stalks = marks(['#5f743b','#789251','#4d6937','#8fa35a']);
    const petals = marks(['#f8eab6','#efe1ab','#d6b877','#dfb95f','#927735']);
    for (let i = 0; i < 13; i++) {
      const x = (rng()-.5)*130, y=-60-rng()*104, base = (rng()-.5)*78;
      stalks.add(i%4,'M'+point(base,2)+'Q'+point((base+x)/2+7,y*.57)+' '+point(x,y));
      for (let j = 1; j<5; j++) {
        const t=.14+j*.13;
        const px=base+(x-base)*t, py=y*t;
        const side=j%2 ? 1 : -1;
        const length=11+rng()*16;
        stalks.add((i+j)%4,'M'+point(px,py)+'q'+point(side*length*.64,-length*.77)+' '+point(side*length,-length*.56));
      }
      const petalsCount = i%3 === 0 ? 7 : 5;
      const radius = 4.2+rng()*6;
      for(let j=0;j<petalsCount;j++) {
        const a=j*2*Math.PI/petalsCount;
        const px = x+Math.cos(a)*radius*.84, py = y+Math.sin(a)*radius*.58;
        petals.add((i+j)%3,ellipse(px,py,radius*.53,radius*.39));
      }
      petals.add(3,ellipse(x,y,radius*.42,radius*.34));
      petals.add(4,ellipse(x+.5,y+.6,radius*.18,radius*.17));
    }
    return stalks.stroke(4.1,.9)+petals.fill(.94);
  }

  function getDrawings() {
    if (!drawings) {
      drawings = {pine:pine(),spruce:conifer(false),fir:conifer(true),sprout:sprout(),flowers:flowers()};
      for (const [kind,tree] of Object.entries(canopies)) drawings[kind] = broadleaf(kind,tree);
    }
    return drawings;
  }

  const species = kind => kinds.includes(kind) ? kind : 'spruce';
  const safePrefix = prefix => 'ph-tree-' + String(prefix || 'grove').replace(/[^a-z0-9_-]/gi,'-');
  function href(kind,prefix) { return '#' + safePrefix(prefix) + '-' + species(kind); }
  function defs(prefix, kind) {
    const source = getDrawings();
    return (kind ? [species(kind)] : kinds).map(name => {
      const id = href(name,prefix).slice(1);
      const drawing = source[name].replaceAll('$-',id+'-');
      const gradients = drawing.match(/<linearGradient[\s\S]*?<\/linearGradient>/g) || [];
      return gradients.join('')+'<symbol id="'+id+'" viewBox="'+frame+'" overflow="visible">'+
        drawing.replace(/<linearGradient[\s\S]*?<\/linearGradient>/g,'')+'</symbol>';
    }).join('');
  }

  function use(kind,prefix) {
    return '<use href="' + href(kind,prefix) + '" x="-80" y="-178" width="160" height="186"/>';
  }
  function svg(kind,prefix = 'art-' + ++serial) {
    return '<svg class="forest-vector-tree" viewBox="'+frame+'" aria-hidden="true" focusable="false"><defs>'+
      defs(prefix,kind)+'</defs>'+use(kind,prefix)+'</svg>';
  }

  return {defs,href,use,svg};
})();
