// Fictional material included with the app so a new reader can try book import.
export const sampleBook = {
  id: '0401cfb0-f683-475c-ba5f-9b18e332fae8',
  title: 'The Window Seat',
  scenes: [
    [
      'The evening bus drew up just as the rain began. Leela set her bag on the seat beside her to keep it out of the puddle in the aisle.',
      'At the next stop, her brother stepped aboard with a folded newspaper under his arm.'
    ],
    [
      'He shook the rain from his sleeves and handed her the paper. Inside was the window latch he had promised to fix.',
      'Leela lifted her bag. The window seat was still warm.'
    ]
  ]
};

const passage = 'The window seat was still warm.';
const paragraph = sampleBook.scenes[1][1];
export const sampleBookNote = {
  id: '407be4b4-6a80-4910-9bb7-ca2ccc7d59cd',
  from: 'Mira',
  body: 'We used to save each other the window seat, even when we were going only two stops.',
  anchor: {
    book: sampleBook.id,
    page: 1,
    paragraph: 1,
    start: paragraph.indexOf(passage),
    end: paragraph.length,
    line: passage
  }
};
