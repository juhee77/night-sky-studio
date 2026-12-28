// 처음 시작을 쉽게: 할 일을 하나씩 해낼 때마다 다음 기능이 열린다. 공작소는 처음부터 열려 있고,
// 아직 안 열린 의뢰소·발사장은 자물쇠로 보인다 (숨기면 있는 줄도 모른다). 누르면 여는 방법을 알려 준다.
// 위 막대의 「다음: …」 버튼이 지금 할 일을 알려 준다. 이 기기의 브라우저에만 저장한다
// (서버판이면 단계에 처음 도달할 때 단계 이름만 이름 없이 알려, 어디서 막히는지 센다: remote.reportStep).

import { reportStep } from './remote.ts';

const KEY = 'nss:progress';

export type Goal = 'auto' | 'watch' | 'shell-saved' | 'delivered' | 'build-saved';

/** 열리는 기능 (화면에서는 이 이름이 붙은 요소를 숨기거나 보인다) */
export type Feature = 'capture' | 'office' | 'site' | 'build' | 'bench' | 'live';

interface Step {
  goal: Goal;
  /** 「다음:」 버튼에 보일 할 일 */
  todo: string;
  /** 해내면 열리는 기능과 안내 */
  opens: Feature[];
  opened: string;
}

export const STEPS: Step[] = [
  { goal: 'auto', todo: '「자동 연출」로 첫 쇼 만들기', opens: ['capture'], opened: '「더 보기」의 사진 · 영상 · 나란히 · 직접 쏘기. 쇼를 사진이나 영상으로 남기고, 두 자리에서 나란히 보고, 음악에 맞춰 직접 쏴 볼 수 있습니다.' },
  { goal: 'watch', todo: '「감상」으로 내 쇼 보기', opens: ['office'], opened: '의뢰소. 손님의 의뢰를 받아 쇼를 납품하고 돈과 평판을 모읍니다.' },
  { goal: 'shell-saved', todo: '공작소에서 내 불꽃을 만들어 서랍에 저장하기', opens: ['site'], opened: '발사장. 위에서 내려다보며 바지선·다리·지상 틀 자리를 정합니다.' },
  { goal: 'delivered', todo: '의뢰소에서 의뢰 하나 납품하기', opens: ['build'], opened: '공작소의 제작 공방. 알 속에 별을 직접 붙여 만듭니다.' },
  { goal: 'build-saved', todo: '제작 공방에서 알을 만들어 저장하기', opens: ['bench', 'live'], opened: '작업대와 실전 모드. 배합부터 손으로 만들고, 허가와 장비까지 맞춰 쏘아 보세요.' },
];

/** 자물쇠로 보이는 작업 공간 버튼 */
const PLACES = [
  { feature: 'office', id: 'office-btn', name: '의뢰소' },
  { feature: 'site', id: 'site-btn', name: '발사장' },
] as const;

export class Progress {
  private done = new Set<Goal>();
  private listeners = new Set<() => void>();
  /** 새 기능이 열리면 알린다 */
  onOpen: (message: string) => void = () => {};

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        for (const g of JSON.parse(raw) as Goal[]) if (STEPS.some((s) => s.goal === g)) this.done.add(g);
      } else {
        // 이미 쓰던 사람(시작 안내를 봤거나 의뢰 기록이 있음)은 모두 열린 채로 시작한다.
        const career = JSON.parse(localStorage.getItem('nss:career') ?? 'null') as { history?: unknown[] } | null;
        if (localStorage.getItem('nss:guided') === '1' || career?.history?.length) this.openAll(false);
        else reportStep('start');
        this.save();
      }
    } catch {
      // 저장소를 못 쓰면 모두 열어 둔다 (막혀서 못 쓰는 것보다 낫다).
      for (const s of STEPS) this.done.add(s.goal);
    }
  }

  on(fn: () => void): void {
    this.listeners.add(fn);
  }

  /** 지금 몇 걸음째인지: 앞에서부터 연달아 해낸 할 일 수 */
  get level(): number {
    const i = STEPS.findIndex((s) => !this.done.has(s.goal));
    return i < 0 ? STEPS.length : i;
  }

  /** 지금 할 일 (다 했으면 null) */
  get next(): Step | null {
    return STEPS[this.level] ?? null;
  }

  can(f: Feature): boolean {
    return STEPS.slice(0, this.level).some((s) => s.opens.includes(f));
  }

  /** 할 일을 해냈다. 순서보다 먼저 해 둔 것도 기억해 두었다가, 앞 걸음을 마치면 같이 열린다. */
  did(goal: Goal): void {
    if (this.done.has(goal)) return;
    const before = this.level;
    this.done.add(goal);
    reportStep(goal);
    this.save();
    const after = this.level;
    if (after > before) {
      const opened = STEPS.slice(before, after).map((s) => s.opened).join(' ');
      const next = this.next;
      this.onOpen(`새로 열렸습니다: ${opened}${next ? ` 다음 할 일: ${next.todo}` : ' 이제 모든 기능이 열렸습니다.'}`);
    }
  }

  openAll(notify = true): void {
    for (const s of STEPS) this.done.add(s.goal);
    if (notify) this.save();
  }

  restart(): void {
    this.done.clear();
    this.save();
  }

  /** 이 기능을 열려면 해야 할 일들 (이미 해낸 것은 뺀다) */
  private wayTo(f: Feature): string {
    const last = STEPS.findIndex((s) => s.opens.includes(f));
    return STEPS.slice(this.level, last + 1).filter((s) => !this.done.has(s.goal)).map((s) => s.todo).join(' → ');
  }

  /** 잠긴 작업 공간을 누르면 창을 여는 대신 여는 방법을 알려 준다. 버튼에 다른 동작을 달기 전에 부른다. */
  guard(tell: (message: string) => void): void {
    for (const { feature, id, name } of PLACES) {
      document.getElementById(id)?.addEventListener('click', (e) => {
        if (this.can(feature)) return;
        e.stopImmediatePropagation();
        tell(`「${name}」 여는 방법: ${this.wayTo(feature)}. 바로 쓰려면 「도움말」에서 「모두 열기」를 누르세요.`);
      });
    }
  }

  /** 위 막대를 지금 걸음에 맞춘다: 작업 공간은 자물쇠로, 「더 보기」는 열릴 때까지 숨긴다 */
  apply(): void {
    document.getElementById('more-btn')?.classList.toggle('locked', !this.can('capture'));
    for (const { feature, id, name } of PLACES) {
      const b = document.getElementById(id);
      if (!b) continue;
      const sealed = !this.can(feature);
      b.classList.toggle('sealed', sealed);
      if (sealed) b.setAttribute('aria-label', `${name} (잠김)`);
      else b.removeAttribute('aria-label');
    }
  }

  private save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify([...this.done]));
    } catch {
      // 저장하지 못해도 이번 창에서는 계속 쓴다.
    }
    for (const fn of this.listeners) fn();
  }
}

export const progress = new Progress();
