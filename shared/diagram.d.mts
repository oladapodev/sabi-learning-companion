export interface DiagramNode {id:string;label:string;detail:string;column:number;row:number;shape:'card'|'circle'|'file'|'commit';tone:'primary'|'blue'|'amber'|'red'|'brown';icon?:string|null;brand?:string|null;step?:number|null}
export interface Diagram {groups?:Array<{id:string;label:string;members:string[]}>;title:string;subtitle:string;nodes:DiagramNode[];edges:Array<{from:string;to:string;label:string;tone:'primary'|'blue'|'red'|'amber'|'ink'}>;focus:string|null;takeaway:string}
export function validateDiagram(raw:unknown):Diagram|null;
