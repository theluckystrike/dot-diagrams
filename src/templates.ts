import type { Engine } from './dot';

export interface DotTemplate {
	id: string;
	name: string;
	description: string;
	engine: Engine;
	source: string;
}

export const DOT_TEMPLATES: readonly DotTemplate[] = [
	{
		id: 'flowchart',
		name: 'Flowchart',
		description: 'Top-down process flow with a decision branch',
		engine: 'dot',
		source: `digraph Flowchart {
  rankdir=TB;
  node [shape=box, style=rounded];

  start [label="Start", shape=ellipse];
  check [label="Valid?", shape=diamond];
  process [label="Process"];
  retry [label="Fix input"];
  done [label="Done", shape=ellipse];

  start -> check;
  check -> process [label="yes"];
  check -> retry [label="no"];
  retry -> check;
  process -> done;
}`,
	},
	{
		id: 'architecture',
		name: 'Architecture',
		description: 'Left-to-right layered system with clusters',
		engine: 'dot',
		source: `digraph Architecture {
  rankdir=LR;
  node [shape=box, style=rounded];

  subgraph cluster_client {
    label="Client";
    web [label="Web app"];
    mobile [label="Mobile app"];
  }

  subgraph cluster_backend {
    label="Backend";
    api [label="API gateway"];
    worker [label="Worker"];
    db [label="Database", shape=cylinder];
  }

  web -> api;
  mobile -> api;
  api -> db;
  api -> worker;
  worker -> db;
}`,
	},
	{
		id: 'state-machine',
		name: 'State machine',
		description: 'Directed states with start and terminal nodes',
		engine: 'dot',
		source: `digraph StateMachine {
  rankdir=LR;
  node [shape=circle];

  idle [label="Idle"];
  running [label="Running"];
  paused [label="Paused"];
  done [label="Done", shape=doublecircle];

  idle -> running [label="start"];
  running -> paused [label="pause"];
  paused -> running [label="resume"];
  running -> done [label="finish"];
}`,
	},
	{
		id: 'network',
		name: 'Network topology',
		description: 'Undirected spring layout using neato',
		engine: 'neato',
		source: `// engine: neato
graph Network {
  node [shape=box, style=rounded];

  router -- switch_a;
  router -- switch_b;
  switch_a -- web_1;
  switch_a -- web_2;
  switch_b -- db_primary;
  switch_b -- db_replica;
}`,
	},
	{
		id: 'radial',
		name: 'Circular hub',
		description: 'Circular layout using circo for related concepts',
		engine: 'circo',
		source: `// engine: circo
graph Concepts {
  node [shape=ellipse];

  core [label="Core"];
  core -- notes;
  core -- tasks;
  core -- projects;
  core -- archive;
  notes -- projects;
  tasks -- projects;
}`,
	},
	{
		id: 'er-diagram',
		name: 'Entity relationship',
		description: 'Record nodes showing tables and foreign keys',
		engine: 'dot',
		source: `digraph ER {
  rankdir=LR;
  node [shape=record];

  user [label="{User|id : int\\l|email : text\\l}"];
  order [label="{Order|id : int\\l|user_id : int\\l|total : num\\l}"];
  item [label="{LineItem|id : int\\l|order_id : int\\l|sku : text\\l}"];

  user -> order [label="1..*"];
  order -> item [label="1..*"];
}`,
	},
];

/** Filters starter templates by name, description, id, or layout engine (case-insensitive). */
export function filterTemplates(query: string, templates: readonly DotTemplate[] = DOT_TEMPLATES): DotTemplate[] {
	const q = query.trim().toLowerCase();
	if (!q) return [...templates];
	return templates.filter(
		(t) =>
			t.name.toLowerCase().includes(q) ||
			t.description.toLowerCase().includes(q) ||
			t.engine.toLowerCase().includes(q) ||
			t.id.toLowerCase().includes(q),
	);
}

/** Formats a DOT template as a fenced ```dot code block ready to insert into a note. */
export function formatTemplateBlock(template: DotTemplate): string {
	return `\`\`\`dot\n${template.source.trim()}\n\`\`\`\n`;
}
