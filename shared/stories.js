// Scene tags are editorial decisions. A shared motif can open a note across different stories.
export const themes = {
  quiet: 'Someone helps without asking for credit',
  signal: 'A small sign carries a secret meaning',
  thanks: 'Someone finds a way to say thank you',
  included: 'Someone makes room for another person',
  roles: 'Two people switch roles',
  reunion: 'Someone finds what they lost'
};
export const originals = [
  {
    id:'tea', title:'One More Tea', location:'Avadi Station', genre:'Slice of life', cover:0,
    intro:'A watchman pays for two teas and leaves with one.',
    scenes:[
      ['At a tea stall opposite Avadi station, a night watchman put ₹24 on the counter. A glass of tea cost ₹12. He drank one and left.',
       'Selvi drew a short white line on the wooden doorframe. Above her head, the clock was seven minutes fast.',
       'I was new at the stall. I asked if I should run after him with his change.',
       '“You’ll be the one running if you don’t wash those glasses,” she said.'],
      ['The railway clerks came in for tea. Both men checked the clock and took their glasses outside. A clock repairman eating his breakfast reached up and set the hands to station time.',
       '“Put it back,” Selvi said.',
       '“It was fast.”',
       '“I know. When my clock says the train is due, they have seven minutes to walk to the platform.”',
       'He looked at the empty glasses on the doorstep. Very gently, he moved the minute hand forward.'],
      ['After school, a boy in a blue shirt counted three coins onto the counter. I reached for a smaller glass.',
       'Selvi folded his fingers back over the coins. “The man who just finished his night shift paid for yours this morning.”',
       '“Which man?”',
       'She shrugged. “He asked me to forget.”',
       'She poured a full glass and wiped the white line off the doorframe.'],
      ['At closing time the boy came back with a piece of chalk. He drew a crooked star beside the door.',
       '“What’s that for?” asked Selvi.',
       '“So he knows I said thank you.”',
       'The next morning I was early. I wanted to see the watchman’s face. He stood in the doorway for a long time, then came in as usual and left ₹24.',
       'This time, when I drew the line, I took care to leave the star.']
    ],
    tags:[[],[],['quiet','signal'],['thanks']],
    quiz:[['Why was the clock seven minutes fast?','It gave the clerks time to walk to the train.'],['What did the chalk line mean?','The watchman had prepaid for a drink. Selvi erased the line after serving the boy.'],['Why did the boy draw a star?','He wanted to thank the watchman without knowing his name.']]
  },
  {
    id:'class',title:'Thursday Class',location:'Old Town Library',genre:'Family',cover:1,
    intro:'Two chairs, a red dictionary and a lamp pointed the wrong way.',
    scenes:[
      ['Every Thursday after the last bell, Farida took two chairs out of the school library. One was so low her knees nearly touched her chin when she tried it.',
       'She put a red dictionary between them and aimed a desk lamp through the window at the bus stop across the road.',
       '“Nobody can read like that,” I said.',
       '“Nobody’s here yet,” she said.'],
      ['A gust of wind lifted the cover of the dictionary. Two sheets of paper escaped. Farida caught them against a chair.',
       'Across the road, an older woman saw the lamp come on and lifted a paper bag from the bench.',
       '“That’s my signal,” she told the fruit seller. “The lesson is on tonight.”',
       'The next bus came and went without her.'],
      ['The woman arrived with a boy in an oversized school uniform. Her grandson climbed onto the little seat. She sat beside him on the tall one.',
       'Farida had quietly moved the chairs outside because the woman was embarrassed to practise in front of the evening class. Here they had the whole courtyard to themselves.',
       '“Same as last week?” Farida asked. The boy nodded and opened his notebook.'],
      ['His grandmother took the pencil and wrote her name. He read it aloud, one syllable at a time, then gave her a gold star.',
       '“I taught him how to hold that pencil,” she told me. “Now he’s teaching me.”',
       'Farida pressed the sheets flat under the dictionary. It was the only book heavy enough to keep the wind from stealing their handwriting practice.',
       'The next Thursday, I switched on the lamp.']
    ],
    tags:[[],['signal'],['quiet','included'],['roles']],
    quiz:[['Who was the lamp meant for?','The grandmother at the bus stop looked for it to know the lesson was on.'],['Why did they sit outside?','The grandmother wanted a private place to practise.'],['Who was teaching whom?','The grandson was teaching his grandmother to write.']]
  },
  {
    id:'frame',title:'The Last Frame',location:'Marina Beach',genre:'Mystery',cover:2,
    intro:'A photographer saves the last shot on every roll.',
    scenes:[
      ['At Ravi’s photo studio, closing time came with three unusual rules. Leave the blue stool by the door. Save the last frame of film. Keep the smallest portrait in the window facing the street, even after the lights go out.',
       'I copied them into the back of the order book on my first day.',
       'By Friday I’d broken two of them.'],
      ['A girl leaned in to study the tiny portrait. I had already put the stool away. She rose on her toes, then gave up.',
       'Without a word Ravi slipped outside, put the blue stool below the high sill and went straight back to his work. When she turned to see who had left it there, the door was already swinging shut.',
       'She looked at the photograph for a long time and ran off down the road.'],
      ['I turned out the lights as a family filed out after their portrait.',
       '“We still have one shot left,” Ravi said. He called them back and handed the camera to the smallest child.',
       '“The last picture on every roll is for the person who took all the others.”',
       'For once he stood in front of the lens. The little boy asked him to straighten his collar.'],
      ['The girl from the window came back with a woman in a yellow sari. The woman took one look at the tiny portrait and ran to the counter.',
       '“Have you found him?”',
       'A tail thumped against the underside of the desk. Before Ravi could say a word, a very sleepy brown dog bounded into her arms.',
       'That night I put the blue stool back by the door. I left a space in the window for the next photograph.']
    ],
    tags:[[],['quiet','included'],['roles'],['reunion']],
    quiz:[['Why leave the stool outside?','It helped children see over the high window sill.'],['Who was the last photograph for?','Ravi wanted the photographer to appear in a picture too.'],['What was in the smallest portrait?','A lost dog, waiting in the studio for his owner.']]
  }
];
