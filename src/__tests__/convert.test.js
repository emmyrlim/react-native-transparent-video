const {
  chooseFps,
  chooseSize,
  parseArguments,
} = require('../../bin/convert-transparent-video');

describe('convert-transparent-video', () => {
  it('names the output after the input', () => {
    const output = (input) => parseArguments([input]).output;

    expect(output('a/cat.gif')).toBe('a/cat.mp4');
    expect(output('a/cat_%03d.png')).toBe('a/cat.mp4');
    expect(output('a/cat/%03d.png')).toBe('a/cat.mp4');
    expect(output('%d.png')).toBe('video.mp4');
    expect(parseArguments(['cat.gif', 'dog.mp4']).output).toBe('dog.mp4');
  });

  it('reads options', () => {
    expect(
      parseArguments(['--width', '300', 'cat.gif', '--fps=12.5', '--force'])
    ).toEqual({
      input: 'cat.gif',
      output: 'cat.mp4',
      width: 300,
      fps: 12.5,
      quality: 23,
      force: true,
    });
  });

  it.each([
    [[], 'Expected an input'],
    [['a.gif', 'b.mp4', 'c.mp4'], 'Expected an input'],
    [['a.gif', '--size', '3'], 'Unknown option: --size'],
    [['a.gif', '--width', 'big'], '--width must be a number'],
    [['a.gif', '--width'], '--width must be a number'],
    [['a.gif', '--fps', '0'], '--fps must be a number'],
    [['a.mp4'], 'The output would replace the input'],
    [['a.gif', 'b.webm'], 'The output must be an .mp4 file'],
  ])('refuses %j', (args, message) => {
    expect(() => parseArguments(args)).toThrow(message);
  });

  it('chooses the frame rate', () => {
    const fps = (base, average) =>
      chooseFps({ r_frame_rate: base, avg_frame_rate: average });

    expect(fps('25/1', '25/1')).toBe(25);
    // Frames are repeated to have at least 20 per second
    expect(fps('10/1', '10/1')).toBe(20);
    expect(fps('15/1', '15/1')).toBe(30);
    expect(fps('1/1', '1/1')).toBe(20);
    // Its last frame lasts longer
    expect(fps('10/1', '100/19')).toBe(20);
    expect(fps('50/1', '50/1')).toBe(50);
    expect(fps('100/1', '100/1')).toBe(60);
    // Frames of 30 and 70 milliseconds
    expect(fps('100/1', '20/1')).toBe(30);
    expect(fps('0/0', '0/0')).toBe(30);
  });

  it('chooses even sizes', () => {
    const picture = { width: 241, height: 161 };

    expect(chooseSize(picture)).toEqual({ width: 242, height: 162 });
    expect(chooseSize(picture, 120)).toEqual({ width: 120, height: 80 });
    expect(chooseSize({ width: 300, height: 1 })).toEqual({
      width: 300,
      height: 2,
    });
  });
});
