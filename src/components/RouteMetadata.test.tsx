import { act, cleanup, render } from '@testing-library/react';
import { PageMetadata as Helmet, MetadataProvider as HelmetProvider } from './RouteMetadata';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import RouteMetadata from './RouteMetadata';
afterEach(cleanup);
it('adopts server metadata and keeps one description/canonical after product navigation',async()=>{
  document.head.innerHTML='<meta data-rh="true" name="description" content="server"><link data-rh="true" rel="canonical" href="https://veroro-app.netlify.app/">';
  const page=(product:boolean)=><HelmetProvider><MemoryRouter initialEntries={['/product/qa']}><RouteMetadata/>{product&&<Helmet><title>QA 제품</title><meta name="description" content="QA 원료·영양 정보"/><link rel="canonical" href="https://veroro-app.netlify.app/product/qa/slug"/></Helmet>}</MemoryRouter></HelmetProvider>;
  const view=render(page(true));await act(async()=>{await new Promise(resolve=>requestAnimationFrame(resolve));});
  expect(document.head.querySelectorAll('meta[name="description"]')).toHaveLength(1);
  expect(document.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
  expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toContain('/product/qa/slug');
  view.rerender(page(false));await act(async()=>{await new Promise(resolve=>requestAnimationFrame(resolve));});
  expect(document.head.querySelectorAll('meta[name="description"]')).toHaveLength(1);
  expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).not.toBe('QA 원료·영양 정보');
});
