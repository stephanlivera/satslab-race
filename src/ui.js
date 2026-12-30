// Every screen outside the driving view: home, story, briefing, endless, garage, pause, results.
// Each screen works by keyboard alone (handleKey) and by mouse alone (buttons). All content is
// built with createElement / textContent.

import { STAGES } from './stages.js';
import { makeStagePreview } from './scenery.js';
import { LEVELS, STAR_SATS, countStars, goalText, isUnlocked, levelStars, nextLevelIndex } from './campaign.js';
import { MAX_LEVEL, UPGRADES, cheapestUpgrade, nextCost } from './upgrades.js';
import { dailyBiome, timeToNextBlock, utcDateKey } from './daily.js';

const LEVEL_COLUMNS = 4;
const RESULTS_GRACE_MS = 300; // ignore Space/Enter taps meant for the run that just ended
const IGNORED_ANY_KEYS = /^(Tab|Control|Alt|Meta|OS|CapsLock|F\d|ContextMenu|Audio|PrintScreen)/;

const OVERLAYS = {
  home: 'homeOverlay',
  story: 'storyOverlay',
  brief: 'briefOverlay',
  endless: 'endlessOverlay',
  garage: 'garageOverlay',
  pause: 'pauseOverlay',
  results: 'gameOverOverlay',
};

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('en-US');

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function button(className) {
  const node = el('button', className);
  node.type = 'button';
  return node;
}

function starRow(stars, className) {
  const row = el('span', className);
  row.setAttribute('role', 'img');
  row.setAttribute('aria-label', `${stars.filter(Boolean).length} of 3 stars`);
  for (const earned of stars) row.append(el('span', earned ? 'star on' : 'star', earned ? '★' : '☆'));
  return row;
}

function goalLabels(level) {
  return [`Finish the ${fmt(level.length)} m`, goalText(level.goals[0]), goalText(level.goals[1])];
}

// fresh[i]: earned just now
function fillGoals(list, level, stars, fresh = []) {
  list.replaceChildren(
    ...goalLabels(level).map((text, i) => {
      const item = el('li', `goal${stars[i] ? ' on' : ''}${fresh[i] ? ' fresh' : ''}`);
      item.append(el('span', 'goal-star', stars[i] ? '★' : '☆'), el('span', 'goal-text', text));
      if (fresh[i]) item.append(el('span', 'goal-pay', `+${STAR_SATS} sats`));
      return item;
    })
  );
}

const biomeName = (id) => STAGES.find((s) => s.id === id).name;
const stageColor = (id) => STAGES.find((s) => s.id === id).accent;

export class GameUI {
  // actions: startStory(index, { intro }), startEndless(stageIndex), startDaily(), retry(), quit(),
  //          resume(), previewStage(stageId), announce(text)
  constructor({ save, audio, actions }) {
    this.save = save;
    this.audio = audio;
    this.actions = actions;
    this.screen = null;
    this.shownAt = 0;
    this.homeIndex = 0;
    this.levelIndex = 0;
    this.stageIndex = Math.max(0, STAGES.findIndex((s) => s.id === save.data.lastStage));
    this.garageIndex = 0;
    this.garageFrom = 'home';
    this.results = null;
    this.previews = new Map(); // stage id -> canvas, drawn once
    this.tiles = [];

    const click = (id, fn) => $(id).addEventListener('click', () => {
      this.audio.unlock();
      fn();
    });
    click('btnStoryBack', () => this.back());
    click('btnEndlessBack', () => this.back());
    click('btnGarageBack', () => this.back());
    click('btnBriefBack', () => this.back());
    click('btnBriefStart', () => actions.startStory(this.levelIndex));
    click('btnStart', () => actions.startEndless(this.stageIndex));
    click('btnResume', () => actions.resume());
    click('btnPauseRestart', () => actions.retry());
    click('btnPauseMenu', () => actions.quit());
    click('btnPrimary', () => this.resultsPrimary());
    click('btnRetry', () => actions.retry());
    click('btnGoGarage', () => this.openGarage('results'));
    click('btnGoMenu', () => this.back());
  }

  // ---------- Screen switching ----------

  // name: a key of OVERLAYS, or null while driving
  setScreen(name, announcement) {
    this.screen = name;
    this.shownAt = performance.now();
    document.activeElement?.blur?.();
    for (const [key, id] of Object.entries(OVERLAYS)) $(id).classList.toggle('hidden', key !== name);
    if (announcement) this.actions.announce(announcement);
  }

  hide() {
    this.setScreen(null);
  }

  back() {
    this.audio.playClick();
    if (this.screen === 'brief') this.showStory(this.levelIndex);
    else if (this.screen === 'garage' && this.garageFrom === 'results') this.showResults(this.results);
    else if (this.screen === 'results') this.actions.quit();
    else this.showHome();
  }

  // ---------- Selectable lists ----------

  // Clicking runs onOpen; moving the mouse over a tile, or focusing it with Tab, selects it
  wireTile(node, index, onSelect, onOpen) {
    node.addEventListener('click', () => {
      this.audio.unlock();
      onSelect(index);
      onOpen(index);
    });
    const select = () => {
      if (!node.classList.contains('selected')) onSelect(index);
    };
    node.addEventListener('focus', select);
    node.addEventListener('pointermove', (e) => {
      if (e.movementX || e.movementY) select(); // not the synthetic move when a screen appears
    });
    this.tiles.push(node);
  }

  markSelected(index) {
    this.tiles.forEach((node, i) => {
      const selected = i === index;
      node.classList.toggle('selected', selected);
      if (selected) node.setAttribute('aria-current', 'true');
      else node.removeAttribute('aria-current');
    });
  }

  // After a keyboard move. Dropping focus keeps Enter on the new selection, not on a tabbed-to tile.
  announceSelected(index) {
    document.activeElement?.blur?.();
    this.audio.playClick();
    this.actions.announce(this.tiles[index]?.getAttribute('aria-label') || '');
  }

  // ---------- Home ----------

  isFirstLaunch() {
    return Object.keys(this.save.data.campaign).length === 0 && this.save.data.lastMode === 'story';
  }

  showHome() {
    const { data } = this.save;
    this.homeIndex = { story: 0, endless: 1, daily: 2 }[data.lastMode];
    this.actions.previewStage(data.lastStage);

    const next = nextLevelIndex(data.campaign);
    const stars = countStars(data.campaign);
    const storyDone = levelStars(data.campaign, LEVELS[LEVELS.length - 1].id)[0];
    const best = this.save.getBest(data.lastStage).bestDistance;
    const today = utcDateKey();
    const todayBest = this.save.getDailyBest(today);
    const upgrade = cheapestUpgrade(data.upgrades);

    let storyText = `Level ${next + 1}: ${LEVELS[next].name}`;
    if (storyDone) storyText = 'The block is delivered. Collect the missing stars.';
    if (stars === LEVELS.length * 3) storyText = 'Every star collected. Legendary.';

    let garageText = 'Everything is maxed out';
    if (upgrade) {
      const name = `${upgrade.track.name} level ${upgrade.level}`;
      garageText = upgrade.cost <= data.sats
        ? `${name} is ready to buy`
        : `${fmt(upgrade.cost - data.sats)} sats to ${name}`;
    }

    const items = [
      ['Story', storyText, `★ ${stars}/${LEVELS.length * 3}`],
      ['Endless', 'Three stages, no finish line', best > 0 ? `BEST ${fmt(best)}m` : 'NEW'],
      ['Daily Block', `${biomeName(dailyBiome(today))} · next block in ${timeToNextBlock()}`,
        todayBest > 0 ? `TODAY ${fmt(todayBest)}m` : 'NOT PLAYED'],
      ['Garage', garageText, `₿ ${fmt(data.sats)}`],
    ];

    this.tiles = [];
    $('homeTiles').replaceChildren(
      ...items.map(([name, text, meta], i) => {
        const tile = button('home-tile');
        const body = el('span', 'tile-body');
        body.append(el('span', 'tile-name', name), el('span', 'tile-text', text));
        tile.append(el('span', 'tile-num', String(i + 1)), body, el('span', 'tile-meta', meta));
        tile.setAttribute('aria-label', `${name}. ${text}. ${meta}`);
        this.wireTile(tile, i, (n) => this.selectHome(n), () => this.openHome());
        return tile;
      })
    );
    this.selectHome(this.homeIndex);

    const notice = $('homeNotice');
    notice.classList.toggle('back-pay', this.save.backPay > 0);
    if (this.save.backPay > 0) {
      notice.textContent = `Back pay: +${this.save.backPay} sats for the distance you already drove`;
    } else {
      notice.textContent = this.save.data.daily.streak > 1 && todayBest > 0
        ? `Daily streak: ${this.save.data.daily.streak} days`
        : 'Land tricks, reach the next gate, build a better buggy.';
    }
    this.setScreen('home', 'Home. SatsLab Hill Climb.');
  }

  selectHome(index) {
    this.homeIndex = index;
    this.markSelected(index);
  }

  openHome() {
    this.audio.playClick();
    if (this.homeIndex === 0) {
      // Newcomers go straight into level 1; its briefing is shown while they drive
      if (this.isFirstLaunch()) this.actions.startStory(0, { intro: true });
      else this.showStory();
    } else if (this.homeIndex === 1) this.showEndless();
    else if (this.homeIndex === 2) this.actions.startDaily();
    else this.openGarage('home');
  }

  // ---------- Story ----------

  showStory(index = nextLevelIndex(this.save.data.campaign)) {
    const progress = this.save.data.campaign;
    $('storyStars').textContent = `★ ${countStars(progress)}/${LEVELS.length * 3}`;

    this.tiles = [];
    $('levelGrid').replaceChildren(
      ...LEVELS.map((level, i) => {
        const unlocked = isUnlocked(progress, i);
        const stars = levelStars(progress, level.id);
        const tile = button(`level-tile${unlocked ? '' : ' locked'}`);
        tile.style.setProperty('--stage-accent', stageColor(level.biome));
        const top = el('span', 'level-top');
        top.append(el('span', 'level-num', String(i + 1)));
        top.append(unlocked ? starRow(stars, 'level-stars') : el('span', 'level-lock', 'LOCKED'));
        tile.append(top, el('span', 'level-name', level.name));
        const time = progress[level.id]?.bestTime;
        tile.append(el('span', 'level-meta', `${level.length} m${time ? ` · ${time.toFixed(1)}s` : ''}`));
        const status = unlocked ? `${stars.filter(Boolean).length} of 3 stars` : 'locked';
        tile.setAttribute('aria-label', `Level ${i + 1}, ${level.name}, ${status}`);
        if (!unlocked) tile.setAttribute('aria-disabled', 'true');
        this.wireTile(tile, i, (n) => this.selectLevel(n), () => this.openLevel());
        return tile;
      })
    );
    this.setScreen('story', 'Story: The Last Block. Choose a level.');
    this.selectLevel(index);
  }

  selectLevel(index) {
    this.levelIndex = index;
    this.markSelected(index);
    const level = LEVELS[index];
    this.actions.previewStage(level.biome);

    const unlocked = isUnlocked(this.save.data.campaign, index);
    const head = el('div', 'detail-head');
    head.append(
      el('strong', '', `${index + 1}. ${level.name}`),
      el('span', 'detail-feature', `${biomeName(level.biome)} · ${level.feature}`)
    );
    const list = el('ul', 'goal-list compact');
    if (unlocked) fillGoals(list, level, levelStars(this.save.data.campaign, level.id));
    else list.append(el('li', 'goal', `Finish level ${index} to unlock this one.`));
    $('levelDetail').replaceChildren(head, list);
  }

  openLevel() {
    if (!isUnlocked(this.save.data.campaign, this.levelIndex)) {
      this.audio.playDenied();
      this.actions.announce(`Locked. Finish level ${this.levelIndex} first.`);
      return;
    }
    this.audio.playClick();
    this.showBrief(this.levelIndex);
  }

  showBrief(index) {
    this.levelIndex = index;
    const level = LEVELS[index];
    this.actions.previewStage(level.biome);
    $('briefKicker').textContent = `LEVEL ${index + 1} · ${biomeName(level.biome).toUpperCase()} · ${level.length} m`;
    $('briefTitle').textContent = level.name;
    $('briefLines').replaceChildren(...level.brief.map((line) => el('p', '', line)));
    fillGoals($('briefGoals'), level, levelStars(this.save.data.campaign, level.id));
    this.setScreen('brief', `Level ${index + 1}, ${level.name}. ${level.brief.join(' ')} Press any key to drive.`);
  }

  // ---------- Endless ----------

  showEndless() {
    this.tiles = [];
    $('stageGrid').replaceChildren(
      ...STAGES.map((stage, i) => {
        const best = this.save.getBest(stage.id);
        const card = button('stage-card');
        card.style.setProperty('--stage-accent', stage.accent);
        const swatch = el('span', 'stage-swatch');
        swatch.append(this.getPreview(stage), el('span', 'stage-num', String(i + 1)));
        const tags = el('span', 'stage-tags');
        tags.append(el('span', 'stage-tag', stage.gravityLabel), el('span', 'stage-tag', stage.gripLabel));
        const bests = el('span', 'stage-best');
        const distance = el('span', '', 'BEST ');
        distance.append(el('strong', '', `${fmt(best.bestDistance)}m`));
        const score = el('span');
        score.append(el('strong', '', fmt(best.bestScore)), ' PTS');
        bests.append(distance, score);
        card.append(swatch, el('span', 'stage-name', stage.name), el('span', 'stage-desc', stage.subtitle), tags, bests);
        card.setAttribute('aria-label', `${stage.name}. Best ${best.bestDistance} meters`);
        // A click selects; START (or a double click) begins the run
        this.wireTile(card, i, (n) => this.selectStage(n), () => this.audio.playClick());
        card.addEventListener('dblclick', () => this.actions.startEndless(i));
        return card;
      })
    );
    this.setScreen('endless', 'Endless. Choose a stage.');
    this.selectStage(this.stageIndex);
  }

  getPreview(stage) {
    let preview = this.previews.get(stage.id);
    if (!preview) {
      preview = makeStagePreview(stage);
      preview.className = 'stage-preview';
      preview.setAttribute('aria-hidden', 'true');
      this.previews.set(stage.id, preview);
    }
    return preview;
  }

  selectStage(index) {
    this.stageIndex = index;
    if (this.screen === 'endless') this.markSelected(index);
    this.actions.previewStage(STAGES[index].id);
  }

  // ---------- Garage ----------

  openGarage(from) {
    this.garageFrom = from;
    this.audio.playClick();
    const upgrade = cheapestUpgrade(this.save.data.upgrades);
    this.garageIndex = upgrade ? UPGRADES.indexOf(upgrade.track) : 0;
    this.renderGarage();
    this.setScreen('garage', `Garage. You have ${this.save.data.sats} sats.`);
  }

  renderGarage() {
    const { sats, upgrades } = this.save.data;
    $('garageSats').textContent = `₿ ${fmt(sats)}`;
    this.tiles = [];
    $('garageList').replaceChildren(
      ...UPGRADES.map((track, i) => {
        const level = upgrades[track.id];
        const cost = nextCost(level);
        const affordable = cost !== null && cost <= sats;

        const row = el('div', `garage-row${affordable ? ' affordable' : ''}`);
        const body = el('span', 'tile-body');
        body.append(
          el('span', 'tile-name', track.name),
          el('span', 'tile-text', level > 0 ? track.total(level) : `${track.effect} per level`)
        );
        const pips = el('span', 'pips');
        pips.setAttribute('role', 'img');
        pips.setAttribute('aria-label', `Level ${level} of ${MAX_LEVEL}`);
        for (let p = 0; p < MAX_LEVEL; p++) pips.append(el('span', p < level ? 'pip on' : 'pip'));

        const buy = button('btn-buy');
        buy.textContent = cost === null ? 'MAX' : `₿ ${fmt(cost)}`;
        buy.setAttribute('aria-label', cost === null
          ? `${track.name} is at maximum level`
          : `Buy ${track.name} level ${level + 1} for ${cost} sats${affordable ? '' : ', not enough sats'}`);
        buy.setAttribute('aria-disabled', String(!affordable));
        buy.addEventListener('click', (e) => {
          e.stopPropagation(); // the row's own click only selects
          this.audio.unlock();
          this.selectUpgrade(i);
          this.buySelected();
        });
        buy.addEventListener('focus', () => this.selectUpgrade(i));

        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', `${track.name}, level ${level} of ${MAX_LEVEL}, ${cost === null ? 'maxed' : `next level costs ${cost} sats`}`);
        row.append(el('span', 'tile-num', String(i + 1)), body, pips, buy);
        this.wireTile(row, i, (n) => this.selectUpgrade(n), () => this.audio.playClick());
        return row;
      })
    );
    this.selectUpgrade(this.garageIndex);
  }

  selectUpgrade(index) {
    this.garageIndex = index;
    this.markSelected(index);
    const track = UPGRADES[index];
    const level = this.save.data.upgrades[track.id];
    const cost = nextCost(level);
    let note = `${track.name}: ${track.total(level)}. Nothing left to buy here.`;
    if (cost !== null) {
      const short = cost - this.save.data.sats;
      note = `${track.name} level ${level + 1}: ${track.total(level + 1)}.`;
      if (short > 0) note += ` ${fmt(short)} more sats needed.`;
    }
    $('garageNote').textContent = note;
  }

  buySelected() {
    const track = UPGRADES[this.garageIndex];
    const level = this.save.data.upgrades[track.id];
    if (!this.save.buyUpgrade(track.id, nextCost(level))) {
      this.audio.playDenied();
      this.actions.announce(nextCost(level) === null ? `${track.name} is maxed out` : 'Not enough sats');
      return;
    }
    this.audio.playPurchase();
    this.renderGarage();
    this.tiles[this.garageIndex].classList.add('bought');
    this.actions.announce(`${track.name} upgraded to level ${level + 1}. ${this.save.data.sats} sats left.`);
  }

  // ---------- Pause ----------

  showPause(title, unconfirmedSats) {
    $('pauseStageTitle').textContent = title;
    $('pauseNote').textContent = unconfirmedSats > 0
      ? `${unconfirmedSats} unconfirmed sats are lost if you restart or quit.`
      : '';
    this.setScreen('pause', 'Paused');
  }

  // ---------- Results ----------

  // r: { mode, level, levelIndex, kicker, kickerClass, title, headline(), completed, distance, score,
  //      time, tricks, flips, stars, record, confirmed, distancePay, lost }
  showResults(r) {
    const firstShow = r !== this.results;
    this.results = r;
    const { record } = r;

    $('goReasonBadge').textContent = r.kicker;
    $('goReasonBadge').className = `modal-kicker ${r.kickerClass}`;
    $('goTitle').textContent = r.title;
    const headline = r.headline();
    $('goHeadline').textContent = headline;

    $('goGoals').classList.toggle('hidden', !r.level);
    if (r.level) fillGoals($('goGoals'), r.level, levelStars(this.save.data.campaign, r.level.id), record.newStars);

    const timed = r.level && r.completed;
    $('goDistanceLabel').textContent = timed ? 'TIME' : 'DISTANCE';
    $('goDistance').textContent = timed ? `${r.time.toFixed(1)}s` : `${fmt(r.distance)}m`;
    let distanceNote = record.newBestDistance && r.distance > 0 ? 'NEW BEST' : `BEST ${fmt(record.bestDistance)}m`;
    if (timed) distanceNote = `BEST ${record.bestTime.toFixed(1)}s`;
    else if (r.level) distanceNote = `OF ${fmt(r.level.length)}m`;
    $('goDistanceNote').textContent = distanceNote;
    $('goScore').textContent = fmt(r.score);
    let scoreNote = '';
    if (r.mode === 'endless') {
      scoreNote = record.newBestScore && r.score > 0 ? 'NEW BEST' : `BEST ${fmt(record.bestScore)}`;
    }
    $('goScoreNote').textContent = scoreNote;
    $('goTricks').textContent = fmt(r.tricks);
    $('goTricksNote').textContent = r.flips > 0 ? `${r.flips} ${r.flips === 1 ? 'FLIP' : 'FLIPS'}` : '';

    const rows = [['Confirmed', r.confirmed], ['Distance pay', r.distancePay]];
    if (record.starSats > 0) rows.push(['Stars', record.starSats]);
    if (record.streakBonus > 0) rows.push([record.streak > 1 ? `Daily, day ${record.streak}` : 'Daily bonus', record.streakBonus]);
    $('goSatsRows').replaceChildren(
      ...rows.map(([name, value]) => {
        const row = el('span', 'sats-row', `${name} `);
        row.append(el('strong', '', `+${fmt(value)}`));
        return row;
      })
    );
    if (r.lost > 0) $('goSatsRows').append(el('span', 'sats-row lost', `Lost unconfirmed ${fmt(r.lost)}`));
    $('goSatsTotal').textContent = `₿ ${fmt(record.totalSats)}`;
    this.renderNextUpgrade();

    const primary = $('btnPrimary');
    primary.textContent = this.hasNextLevel() ? 'NEXT LEVEL ' : 'RETRY ';
    primary.append(el('span', 'btn-key', 'ENTER'));

    this.setScreen('results', `${r.title}. ${headline}. ${record.totalSats} sats earned.`);
    if (firstShow) record.newStars.forEach((fresh, i) => fresh && this.audio.playStar(i, 0.15 + i * 0.16));
  }

  renderNextUpgrade() {
    const { sats, upgrades } = this.save.data;
    const next = cheapestUpgrade(upgrades);
    const node = $('goNextUpgrade');
    if (!next) {
      node.textContent = `You have ₿ ${fmt(sats)}. The garage is maxed out.`;
    } else {
      const name = `${next.track.name} level ${next.level}`;
      node.textContent = next.cost <= sats
        ? `You have ₿ ${fmt(sats)}. ${name} costs ₿ ${fmt(next.cost)}: buy it in the garage.`
        : `You have ₿ ${fmt(sats)} of the ₿ ${fmt(next.cost)} for ${name}.`;
    }
    node.classList.toggle('ready', Boolean(next) && next.cost <= sats);
  }

  hasNextLevel() {
    const r = this.results;
    return Boolean(r?.level && r.completed && r.levelIndex < LEVELS.length - 1);
  }

  resultsPrimary() {
    if (this.hasNextLevel()) {
      this.audio.playClick();
      this.showBrief(this.results.levelIndex + 1);
    } else {
      this.actions.retry();
    }
  }

  // ---------- Keyboard ----------

  // Called for every fresh key press outside of driving
  handleKey(code) {
    const confirm = code === 'Enter' || code === 'NumpadEnter' || code === 'Space';
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(code);
    const number = digit ? Number(digit[1]) : null;
    const dx = code === 'ArrowRight' || code === 'KeyD' ? 1 : code === 'ArrowLeft' || code === 'KeyA' ? -1 : 0;
    const dy = code === 'ArrowDown' || code === 'KeyS' ? 1 : code === 'ArrowUp' || code === 'KeyW' ? -1 : 0;

    switch (this.screen) {
      case 'home':
        if (confirm) this.openHome();
        else this.moveList(this.homeIndex, 4, dx + dy, number, (i) => this.selectHome(i));
        break;

      case 'story':
        if (confirm) this.openLevel();
        else if (code === 'Escape') this.back();
        else if (number !== null) this.moveList(0, LEVELS.length, 0, number || 10, (i) => this.selectLevel(i));
        else if (dx || dy) {
          const to = this.levelIndex + dx + dy * LEVEL_COLUMNS;
          if (to >= 0 && to < LEVELS.length) {
            this.selectLevel(to);
            this.announceSelected(to);
          }
        }
        break;

      case 'brief':
        if (code === 'Escape') this.back();
        else if (!IGNORED_ANY_KEYS.test(code)) this.actions.startStory(this.levelIndex);
        break;

      case 'endless':
        if (confirm) this.actions.startEndless(this.stageIndex);
        else if (code === 'Escape') this.back();
        else this.moveList(this.stageIndex, STAGES.length, dx + dy, number, (i) => this.selectStage(i));
        break;

      case 'garage':
        if (confirm) this.buySelected();
        else if (code === 'Escape' || code === 'KeyG') this.back();
        else this.moveList(this.garageIndex, UPGRADES.length, dx + dy, number, (i) => this.selectUpgrade(i));
        break;

      case 'pause':
        if (code === 'KeyP' || code === 'Escape' || confirm) this.actions.resume();
        else if (code === 'KeyR') this.actions.retry();
        else if (code === 'KeyQ') this.actions.quit();
        break;

      case 'results':
        if (confirm) {
          if (performance.now() - this.shownAt >= RESULTS_GRACE_MS) this.resultsPrimary();
        } else if (code === 'KeyR') this.actions.retry();
        else if (code === 'KeyG') this.openGarage('results');
        else if (code === 'Escape') this.back();
        break;

      default:
    }
  }

  // Arrow step (wraps around) or a direct number
  moveList(current, count, step, number, select) {
    let to = null;
    if (number !== null && number >= 1 && number <= count) to = number - 1;
    else if (step) to = (current + step + count) % count;
    if (to === null) return;
    select(to);
    this.announceSelected(to);
  }
}
