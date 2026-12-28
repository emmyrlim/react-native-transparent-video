import React from 'react';

import type TransparentVideo from 'react-native-transparent-video';
import type { TransparentVideoProps } from 'react-native-transparent-video';
import ParallaxVideo from './ParallaxVideo';

type Props = {
  layers: any[];
  /** Filled with the video of each layer, to call their methods */
  videos?: React.MutableRefObject<(TransparentVideo | null)[]>;
  /** Props applied to the video of every layer */
  videoProps?: Partial<TransparentVideoProps>;
  /** Props applied to the video of the first layer only */
  firstVideoProps?: Partial<TransparentVideoProps>;
};

const Parallax = ({ layers, videos, videoProps, firstVideoProps }: Props) => {
  return (
    <>
      {layers.map((layer: any, index: number) => (
        <ParallaxVideo
          key={'layer' + index}
          ref={(video) => {
            if (videos) {
              videos.current[index] = video;
            }
          }}
          source={layer}
          zIndex={index + 1}
          {...videoProps}
          {...(index === 0 ? firstVideoProps : undefined)}
        />
      ))}
    </>
  );
};

export default Parallax;
