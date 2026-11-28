import { expect, it, vi } from 'vitest';
import { createMeasurementEmitter, type MeasurementFields } from './measurement';
it('deduplicates outcomes, excludes QA and sends only the explicit non-identifying schema',()=>{
  const send=vi.fn();const emit=createMeasurementEmitter(send);
  const fields={outcome:'information_insufficient',source:'detail',cache:'none',durationMs:12.5,email:'PRIVATE',petId:'PRIVATE',memo:'PRIVATE',token:'PRIVATE'};
  emit('lookup_completed',fields as MeasurementFields,'request-1');
  emit('lookup_completed',fields as MeasurementFields,'request-1');
  emit('lookup_completed',{outcome:'found'},'qa-request',true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith({name:'lookup_completed',version:1,outcome:'information_insufficient',source:'detail',cache:'none',durationMs:13});
});
it('never reports facts-only/error as analysis success or revenue and isolates sink failures',()=>{
  const send=vi.fn();const emit=createMeasurementEmitter(send);
  emit('analysis_viewed',{outcome:'facts_only',source:'detail'},'a');emit('lookup_completed',{outcome:'error',source:'detail'},'b');
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/revenue|purchase|analysis_success/);
  const broken=createMeasurementEmitter(()=>{throw new Error('sink failed');});
  expect(()=>broken('product_saved',{outcome:'saved'},'c')).not.toThrow();
});
