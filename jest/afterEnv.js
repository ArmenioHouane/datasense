/* eslint-disable no-undef */
// A Testing Library volta a ativar a flag antes de cada teste; com o servidor real
// as respostas chegam fora de act() e são esperadas com waitFor/findBy.
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
});
