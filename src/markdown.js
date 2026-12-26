import {Lexer} from 'marked';

// Render to selectable plain text. Imported HTML never becomes page markup.
export function markdownText(source){
  const inline=tokens=>tokens.map(token=>{
    if(token.type==='image')return token.text;
    if(token.type==='br')return '\n';
    if(token.tokens)return inline(token.tokens);
    return token.type==='escape'||token.type==='codespan'?token.text:
      (token.text||token.raw||'');
  }).join('');
  const blocks=tokens=>tokens.map(token=>{
    if(token.type==='space'||token.type==='def'||token.type==='hr')return '';
    if(token.type==='list')return token.items.map(item=>'• '+blocks(item.tokens)).join('\n');
    if(token.type==='blockquote')return blocks(token.tokens);
    if(token.type==='table')return [token.header,...token.rows]
      .map(row=>row.map(cell=>inline(cell.tokens)).join(' | ')).join('\n');
    if(token.type==='code')return token.text;
    return token.tokens?inline(token.tokens):(token.text||'');
  }).filter(Boolean).join('\n\n');
  return blocks(Lexer.lex(source));
}
