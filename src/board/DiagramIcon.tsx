import { FileText,Folder,Database,Server,Cloud,Globe,User,Code,Mail,Image,Layers,Cpu,GitBranch,Leaf,Sun,BookOpen,Shield } from 'lucide-react';
import {siGithub,siGit,siPython,siReact,siJavascript,siTypescript,siHuggingface,siDocker,siVercel} from 'simple-icons';
const brands:Record<string,{path:string;hex:string;title:string}>={github:siGithub,git:siGit,python:siPython,react:siReact,javascript:siJavascript,typescript:siTypescript,huggingface:siHuggingface,docker:siDocker,vercel:siVercel};
const icons:Record<string,typeof FileText>={file:FileText,folder:Folder,database:Database,server:Server,cloud:Cloud,browser:Globe,user:User,code:Code,mail:Mail,image:Image,layers:Layers,cpu:Cpu,git:GitBranch,leaf:Leaf,sun:Sun,book:BookOpen,shield:Shield};
export function DiagramIcon({brand,icon,x,y}:{brand?:string;icon?:string;x:number;y:number}){
 const b=brand?brands[brand]:null;
 if(b)return <svg x={x} y={y} width={28} height={28} viewBox="0 0 24 24" role="img" aria-label={b.title}><path d={b.path} fill={`#${b.hex}`}/></svg>;
 const Icon=icon?icons[icon]:null;
 return Icon?<svg x={x} y={y} width={28} height={28} viewBox="0 0 24 24"><Icon size={24} strokeWidth={1.5} color="currentColor"/></svg>:null;
}
