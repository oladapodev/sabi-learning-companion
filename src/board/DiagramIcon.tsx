import { FileText,Folder,Database,Server,Cloud,Globe,User,Code,Mail,Image,Layers,Cpu,GitBranch,Leaf,Sun,BookOpen,Shield } from 'lucide-react';
import catalogue from '../../shared/brands.json';
const brands = new Map(catalogue.map(b => [b.id,b]));
const icons:Record<string,typeof FileText>={file:FileText,folder:Folder,database:Database,server:Server,cloud:Cloud,browser:Globe,user:User,code:Code,mail:Mail,image:Image,layers:Layers,cpu:Cpu,git:GitBranch,leaf:Leaf,sun:Sun,book:BookOpen,shield:Shield};
export function DiagramIcon({brand,icon,x,y,size=28}:{brand?:string;icon?:string;x:number;y:number;size?:number}){
 const b=brand?brands.get(brand):null;
 if(b)return <image x={x} y={y} width={size} height={size} href={b.src} role="img" aria-label={b.title} preserveAspectRatio="xMidYMid meet"/>;
 const Icon=icon?icons[icon]:null;
 return Icon?<svg x={x} y={y} width={size} height={size} viewBox="0 0 24 24"><Icon size={24} strokeWidth={1.5} color="currentColor"/></svg>:null;
}
