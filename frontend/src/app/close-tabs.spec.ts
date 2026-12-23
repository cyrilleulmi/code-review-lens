import { TestBed } from '@angular/core/testing';
import { NEVER, Subject } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Api, PrKey, ReviewBundle } from './api';
import { ReviewStore } from './review.store';
import { Workspace } from './workspace';

const key = (number: number) => ({ provider: 'github', owner: 'o', repo: 'web', number, title: `PR ${number}` });

/** Closing tabs through the store: what is shown afterwards, also while a pull request is still loading. */
describe('closing tabs', () => {
  let requested: number[];
  let answers: Map<number, Subject<ReviewBundle>>;
  let store: ReviewStore;
  let workspace: Workspace;

  const numbers = () => workspace.tabs().map((tab) => tab.number);
  const answer = (number: number) => answers.get(number)!.next({
    pr: { ...key(number), headSha: 'abc' }, files: [],
    analysis: { segments: [], categories: [], flows: [], tests: [], components: [], componentEdges: [] },
    state: { lines: {}, disabledCategories: [], log: [] },
  } as unknown as ReviewBundle);
  const show = (number: number) => {
    store.activate(key(number));
    answer(number);
  };

  beforeEach(() => {
    localStorage.clear();
    requested = [];
    answers = new Map();
    // only the bundles answer; everything else the store asks for stays open
    const api = new Proxy({}, {
      get: (_, method) => method !== 'bundle' ? () => NEVER : (pr: PrKey) => {
        requested.push(pr.number);
        answers.set(pr.number, new Subject());
        return answers.get(pr.number);
      },
    });
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }] });
    store = TestBed.inject(ReviewStore);
    workspace = TestBed.inject(Workspace);
    [1, 2, 3].forEach((n) => workspace.openTab(key(n)));
  });

  it('leaves the pull request shown alone when another tab is closed', () => {
    show(1);
    store.closeTab(key(2));

    expect(numbers()).toEqual([1, 3]);
    expect(store.prKey()?.number).toBe(1);
    expect(requested).toEqual([1]);
  });

  it('closes the others and shows the one kept', () => {
    show(1);
    store.closeOtherTabs(key(3));
    answer(3);

    expect(numbers()).toEqual([3]);
    expect(store.prKey()?.number).toBe(3);
  });

  it('stays on the start page when the others are closed there', () => {
    store.closeOtherTabs(key(3));

    expect(numbers()).toEqual([3]);
    expect(requested).toEqual([]);
  });

  it('closes all and goes to the start page, also after a restart of the browser', () => {
    show(1);
    store.closeAllTabs();

    expect(numbers()).toEqual([]);
    expect(store.bundle()).toBeNull();
    expect(JSON.parse(localStorage.getItem('scr.openTabs')!)).toEqual([]);
  });

  it('does not open a tab again that was closed while its pull request was loading', () => {
    show(1);
    store.closeTab(key(1)); // 2 starts to load …
    store.closeTab(key(2)); // … and is closed before it is there
    answer(2);
    answer(3);

    expect(numbers()).toEqual([3]);
    expect(store.prKey()?.number).toBe(3);

    store.activate(key(3));
    store.closeAllTabs();
    answer(3);
    expect(numbers()).toEqual([]);
    expect(store.loading()).toBeNull();
  });
});
