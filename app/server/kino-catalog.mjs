/** Catalog exposed by Stickman Kino (`stickman list ...`), used in prompts. */
export const POSES = [
  'stand', 'idle', 'walkA', 'walkB', 'runA', 'runB', 'sneakA', 'sneakB', 'crouch', 'leap', 'tuck',
  'climbA', 'climbB', 'hang', 'sit', 'sitEdge', 'slump', 'sitFloor', 'relax', 'meditate', 'kneel',
  'lie', 'lieFront', 'point', 'pointUp', 'present', 'waveA', 'waveB', 'cheer', 'think', 'shrug',
  'handsHips', 'armsCross', 'facepalm', 'sad', 'surprise', 'scared', 'thumbsUp', 'salute', 'bow',
  'explainA', 'explainB', 'push', 'pull', 'carry', 'lift', 'windup', 'release', 'typing', 'balance',
  'danceA', 'danceB', 'stumble', 'victory',
];

export const PROPS = [
  'anchor', 'app', 'arrowdown', 'arrowright', 'arrowup', 'atom', 'balloon', 'bank', 'barchart',
  'battery', 'bed', 'bell', 'bike', 'bomb', 'book', 'box', 'brain', 'brick', 'briefcase', 'broom',
  'browser', 'bug', 'building', 'bulb-off', 'calendar', 'camera', 'car', 'cart', 'cash', 'chain',
  'chair', 'chartdown', 'chartup', 'chat', 'chats', 'checkbox', 'chip', 'clapper', 'clipboard',
  'clock', 'cloud', 'code', 'coffee', 'coin', 'coins', 'compass', 'creditcard', 'crown', 'cursor',
  'database', 'desk', 'dice', 'director-chair', 'dishes', 'dna', 'document', 'door', 'drop',
  'envelope', 'error', 'exclamation', 'eye', 'factory', 'filmreel', 'filmstrip', 'filter', 'fire',
  'flag', 'flask', 'folder', 'fridge', 'funnel', 'gavel', 'gear', 'gears', 'ghost', 'gift', 'globe',
  'hammer', 'hand', 'handshake', 'hashtag', 'headphones', 'heart', 'heartbeat', 'hourglass', 'house',
  'idcard', 'infinity', 'key', 'keyboard', 'ladder', 'laptop', 'laundry', 'leaf', 'lightbulb',
  'lightning', 'link', 'lock', 'magnet', 'magnifier', 'mailopen', 'map', 'mappin', 'medal',
  'megaphone', 'mic', 'microscope', 'minus', 'moneybag', 'monitor', 'moon', 'mountain', 'mouse',
  'music', 'network', 'notebook', 'openbook', 'pen', 'pencil', 'percent', 'phone', 'piechart',
  'piggybank', 'pill', 'pin', 'pizza', 'plane', 'plant', 'play', 'plug', 'plus', 'popcorn',
  'presentation', 'puzzle', 'qrcode', 'question', 'raincloud', 'receipt', 'refresh', 'report',
  'road', 'robot', 'rocket', 'scale', 'seedling', 'server', 'shield', 'ship', 'shoe', 'shop',
  'signal', 'signpost', 'sink', 'skull', 'slider', 'snowball', 'snowflake', 'sofa', 'sparkle',
  'sponge', 'spotlight', 'spray', 'stack', 'stairs', 'star', 'sticky', 'stopwatch', 'success', 'sun',
  'tablet', 'tag', 'target', 'terminal', 'thought', 'thumbsup', 'ticket', 'toggle', 'toolbox',
  'train', 'trashbag', 'tree', 'trophy', 'truck', 'tv', 'umbrella', 'unlock', 'user', 'users',
  'vacuum', 'video', 'wallet', 'wand', 'warning', 'washer', 'whiteboard', 'wifi', 'window', 'wrench',
];

export const CHARACTERS = [
  'classic', 'filled', 'zeke', 'office', 'exec', 'builder', 'scientist',
  'grad', 'king', 'chef', 'dress', 'kid', 'robot', 'agent',
];

export const THEMES = ['light', 'dark', 'paper', 'chalkboard', 'blueprint', 'neon', 'studio', 'sunset'];

/** Human-readable direction for the director prompt. */
export const THEME_GUIDE = {
  light: 'nền trắng, mực đen, ba màu nhấn; sạch, rõ, phù hợp giải thích và kinh doanh.',
  dark: 'nền gần đen, mực trắng, nhấn hồng/xanh; hợp công nghệ, AI, video ngắn.',
  paper: 'giấy ấm có vân nhẹ, chữ viết tay; hợp kể chuyện, tài chính cá nhân.',
  chalkboard: 'bảng xanh có phấn; hợp bài giảng, lịch sử, toán.',
  blueprint: 'nền xanh kỹ thuật có lưới; hợp sản phẩm, kiến trúc, khoa học.',
  neon: 'nền đen có quầng sáng; hợp game, AI, năng lượng.',
  studio: 'studio sáng có lưới phối cảnh; hợp keynote sản phẩm.',
  sunset: 'trời cam ấm; hợp động lực, sức khỏe, du lịch.',
};

export const CAPABILITIES = [
  // Scene / figure
  'sc.ground({style:"line"|"grass"|"none"})',
  'sc.character(preset,{x,y,size,shirt,hair,glasses,face:"dots",facing:1|-1})',
  'sc.figure({x,y,character,size,shirt,hair,glasses,face:"dots",facing,pose})',
  'figure.walkTo(x,t) · runTo · jumpTo · climbTo · moveTo · face(dir,t)',
  'figure.reach(x,y,t) · point(x,y,t) · tap(x,y,t) · present(t) · hold(prop,t) · throw(prop,x,y,t)',
  'figure.pose(name,t) · sit(t,seatY) · sitFloor(t) · standUp(t) · kneel(t)',
  'figure.emote("happy"|"grin"|"neutral"|"surprised"|"worried"|"sad",t) · blink(t) · blinks(t0,t1)',
  'figure.nod(t) · wave(t) · shrug(t) · think(t) · surprise(t) · facepalm(t) · victory(t) · dance(t0,t1)',
  'figure.lookAt(x,y,t) · talk(t0,t1) · typing(t0,t1) · push(t0,t1,dx) · pull(t0,t1,dx)',
  // Layout / layers
  'sc.prop(name,{x,y,size,layer:"back"|"front"|"world"|"ui",accent,rotation})',
  'sc.props(name,n,{x,y,size,gap,cols,layer})',
  'sc.rect(x,y,w,h,{r,fill,color,width,layer}) · sc.circle(x,y,r,{...})',
  'sc.line(...) · sc.curve(...) · sc.arrow(x1,y1,x2,y2,{bend,head,dash}).draw(t)',
  'sc.env.room({night,window,frame,lamp}) · office({x}) · stage({x}) · park() · city({y})',
  'sc.env.hills() · mountains() · clouds({n,drift}) · trees({n,x0,x1}) · road({scroll:[t0,t1]})',
  'sc.env.ocean() · space() · night()',
  // Text
  'sc.title(text,{y,size,kicker,sub}).in(t)',
  'sc.text(text,{x,y,size,align,width,color,font}) → .in(t,"words"|"pop"|"slam"|"rise"|"type")',
  'sc.lowerThird(name,role,t,{out}) · sc.label(text,x,y,pointX,pointY).in(t)',
  'sc.bubble(figureOrPoint,"text",t,d) · sc.list([...],{x,y,gap,icon}).in(t,step)',
  'sc.quote(text,who,t) · sc.slam([...],t) · tx.highlight(word,t) · tx.underline(word,t)',
  // Data
  'sc.counter(v,{...}).count(t) · sc.stat(v,label).in(t) · sc.progress({w}).to(pct,t)',
  'sc.barChart({x,y,w,h,data:[{label,value}],max,suffix,values}).grow(t)',
  'sc.hbarChart({...}) · sc.lineChart({series|values,labels}).draw(t)',
  'sc.pieChart({data,donut}).grow(t) · sc.gauge({r}).to(v,t)',
  'sc.flow({nodes,edges}).build(t) · sc.timeline({items}).build(t)',
  'sc.versus({leftTitle,rightTitle}).in(t) · sc.matrix({quadrants,xLabel,yLabel}).build(t)',
  'sc.venn({sets}).build(t) · sc.network({n,icons}).build(t) · sc.pyramid({levels}).build(t)',
  'sc.cycle({steps}).build(t) · sc.funnelStages({stages}).build(t) · sc.table({rows}).build(t)',
  'sc.balance({left,right}).tip(deg,t)',
  // Effects / camera / transitions
  'sc.fx.confetti · burst · sparkle · puff · ripple · emphasis · thought · sweat',
  'sc.fx.impact · zap · smoke · explode · flash · speedLines · rain · orbit · gather · scatter',
  'sc.camera.focus(x,y,zoom,t,d) · zoom · pan · panBy · push(t,d,k) · pull · shake',
  'sc.camera.follow(figure,t0,t1,{k,lead,y}) · whip · tilt',
  'sc.enter(type) · sc.exit(type)  // fade flash wipe-* bars iris ink slide-* zoom blur',
  'sc.cue("word")  // local seconds of that word in this clip',
];
