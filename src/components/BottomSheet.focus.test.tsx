import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import BottomSheet from './BottomSheet';

afterEach(cleanup);
it('focuses the open dialog, traps both Tab boundaries and restores its opener on close',()=>{
  const close=vi.fn();
  const page=(open:boolean)=><><button>성분 열기</button><BottomSheet isOpen={open} onClose={close} title="성분"><button disabled>비활성</button><input aria-label="메모"/></BottomSheet></>;
  const view=render(page(false));const opener=screen.getByRole('button',{name:'성분 열기'});opener.focus();view.rerender(page(true));
  const dialog=screen.getByRole('dialog',{name:'성분'});const first=within(dialog).getByRole('button',{name:'닫기'});const last=within(dialog).getByRole('button',{name:'확인'});
  expect(document.activeElement).toBe(first);last.focus();fireEvent.keyDown(document,{key:'Tab'});expect(document.activeElement).toBe(first);
  fireEvent.keyDown(document,{key:'Tab',shiftKey:true});expect(document.activeElement).toBe(last);
  fireEvent.keyDown(document,{key:'Escape'});expect(close).toHaveBeenCalledOnce();view.rerender(page(false));expect(document.activeElement).toBe(opener);
});
it('does not trap focus while a parent sheet is suspended for another dialog',()=>{
  render(<><button>배경</button><BottomSheet isOpen suspended onClose={()=>{}} title="대기 중">내용</BottomSheet></>);
  const outside=screen.getByRole('button',{name:'배경'});outside.focus();fireEvent.keyDown(document,{key:'Tab'});expect(document.activeElement).toBe(outside);
});
