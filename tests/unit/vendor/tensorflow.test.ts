describe('vendor/tensorflow', () => {
  it('expõe o TensorFlow.js na página', async () => {
    Object.assign(window, { tf: undefined });
    await import('../../../src/vendor/tensorflow');
    expect(typeof window.tf?.tensor2d).toBe('function');
    expect(typeof window.tf?.setBackend).toBe('function');
  });
});
