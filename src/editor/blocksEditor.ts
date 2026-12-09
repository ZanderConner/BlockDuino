import * as Blockly from 'blockly/core';
import { astToBlocks } from '../ast/astToBlocks';
import { blocksToAst } from '../ast/blocksToAst';
import type { Program } from '../ast/types';
import { parseParams, registerBlocks } from '../blocks/definitions';
import { registerDynamicCategories, toolbox, type ToolboxMode } from '../blocks/toolbox';
import type { BlocksView } from './sync';

export type BlocksEditor = BlocksView & { workspace: Blockly.WorkspaceSvg };

export function createBlocksEditor(el: HTMLElement, mode: ToolboxMode): BlocksEditor {
  registerBlocks();
  const ws = Blockly.inject(el, {
    toolbox: toolbox(mode),
    // zelos = rounded, chunky MakeCode-style blocks; big enough to tap.
    renderer: 'zelos',
    // Self-hosted: Blockly's default media URL is a third-party origin.
    media: `${import.meta.env.BASE_URL}blockly-media/`,
    trashcan: true,
    sounds: true,
    zoom: { controls: true, wheel: true, startScale: 0.75, maxScale: 2, minScale: 0.4 },
    move: { scrollbars: true, drag: true, wheel: false },
    grid: { spacing: 24, length: 2, colour: '#e3e7ee', snap: false },
  });
  registerDynamicCategories(ws, mode);

  ws.addChangeListener((e) => keepFunctionCallsInStep(ws, e));
  ws.addChangeListener(() => showForStepInput(ws));

  return {
    workspace: ws,
    getProgram: () => blocksToAst(ws),
    setProgram(p: Program) {
      Blockly.Events.disable();
      try {
        astToBlocks(p, ws);
        ws.cleanUp();
        showForStepInput(ws);
      } finally {
        Blockly.Events.enable();
      }
    },
    onChange(cb) {
      ws.addChangeListener((e) => {
        if (e.isUiEvent || ws.isDragging()) return;
        if (e.type === Blockly.Events.FINISHED_LOADING) return;
        cb();
      });
    },
  };
}

type CallBlock = Blockly.Block & { funcName: string; setSignature(name: string, params: ReturnType<typeof parseParams> & object): void };

/** When a function is renamed or its inputs change, update every call to it. */
function keepFunctionCallsInStep(ws: Blockly.WorkspaceSvg, e: Blockly.Events.Abstract): void {
  if (e.type !== Blockly.Events.BLOCK_CHANGE) return;
  const change = e as Blockly.Events.BlockChange;
  if (change.element !== 'field' || !change.blockId) return;
  const def = ws.getBlockById(change.blockId);
  if (def?.type !== 'func_def' || (change.name !== 'NAME' && change.name !== 'PARAMS')) return;

  const oldName = change.name === 'NAME' ? String(change.oldValue) : (def.getFieldValue('NAME') as string);
  const params = parseParams(def.getFieldValue('PARAMS') as string) ?? [];
  for (const type of ['func_call_stmt', 'func_call_expr']) {
    for (const call of ws.getBlocksByType(type, false) as CallBlock[]) {
      if (call.funcName === oldName) call.setSignature(def.getFieldValue('NAME') as string, params);
    }
  }
}

/** The "step by" slot of a for loop only matters for += and -=. */
function showForStepInput(ws: Blockly.WorkspaceSvg): void {
  for (const b of ws.getBlocksByType('ctrl_for', false)) {
    const step = b.getFieldValue('STEP') as string;
    const input = b.getInput('BY');
    const visible = step === '+=' || step === '-=';
    if (input && input.isVisible() !== visible) {
      input.setVisible(visible);
      (b as Blockly.BlockSvg).queueRender();
    }
  }
}
