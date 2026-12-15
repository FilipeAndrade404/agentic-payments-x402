import { type Block, type Inline, parseAnswer } from './answer.js';

/** Builds the agent's answer with DOM nodes and textContent only: the text comes from a model. */
function inlineNodes(parts: Inline[]): Node[] {
  return parts.map((part) => {
    if (!part.bold && !part.code) return document.createTextNode(part.text);
    const node = document.createElement(part.code ? 'code' : 'strong');
    node.textContent = part.text;
    return node;
  });
}

function blockNode(block: Block): HTMLElement {
  switch (block.kind) {
    case 'heading': {
      const node = document.createElement('h4');
      node.append(...inlineNodes(block.content));
      return node;
    }
    case 'paragraph': {
      const node = document.createElement('p');
      block.lines.forEach((line, index) => {
        if (index > 0) node.append(document.createElement('br'));
        node.append(...inlineNodes(line));
      });
      return node;
    }
    case 'list': {
      const node = document.createElement(block.ordered ? 'ol' : 'ul');
      for (const item of block.items) {
        const li = document.createElement('li');
        li.append(...inlineNodes(item));
        node.append(li);
      }
      return node;
    }
    case 'table': {
      const wrap = document.createElement('div');
      wrap.className = 'answer-table';
      const table = document.createElement('table');
      const head = document.createElement('tr');
      for (const cell of block.head) {
        const th = document.createElement('th');
        th.append(...inlineNodes(cell));
        head.append(th);
      }
      const thead = document.createElement('thead');
      thead.append(head);
      const tbody = document.createElement('tbody');
      for (const row of block.rows) {
        const tr = document.createElement('tr');
        for (const cell of row) {
          const td = document.createElement('td');
          td.append(...inlineNodes(cell));
          tr.append(td);
        }
        tbody.append(tr);
      }
      table.append(thead, tbody);
      wrap.append(table);
      return wrap;
    }
    case 'rule':
      return document.createElement('hr');
    case 'choice': {
      const node = document.createElement('p');
      node.className = 'answer-choice';
      const label = document.createElement('span');
      label.textContent = 'Loja escolhida';
      const store = document.createElement('strong');
      store.textContent = block.store;
      node.append(label, store);
      return node;
    }
  }
}

export function renderAnswer(target: HTMLElement, text: string): void {
  target.replaceChildren(...parseAnswer(text).map(blockNode));
}
