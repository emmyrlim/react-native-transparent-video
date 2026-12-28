import React from 'react';

import { StyleSheet, Platform, Dimensions } from 'react-native';
import TransparentVideo from 'react-native-transparent-video';
import type { TransparentVideoProps } from 'react-native-transparent-video';
import Animated, {
  useAnimatedSensor,
  SensorType,
  useAnimatedStyle,
  interpolate,
  withTiming,
} from 'react-native-reanimated';

const OFFSET = 50;
const PI = Math.PI;
// Must not be created on each render: the sensor would be registered again each time and, as
// react-native-reanimated 2.9 does not unregister them on Android, the app would end up crashing
const SENSOR_CONFIG = { interval: 10 };

type Props = TransparentVideoProps & { zIndex: number };

const ParallaxVideo = React.forwardRef<TransparentVideo, Props>(
  ({ zIndex, ...videoProps }, ref) => {
    const sensor = useAnimatedSensor(SensorType.ACCELEROMETER, SENSOR_CONFIG);

    const layerStyle = useAnimatedStyle(() => {
      let { x, y, z } = sensor.sensor.value;
      const pitch = Math.abs((Math.atan2(y, z) * 180) / PI) * -1;
      const roll = (Math.atan2(-x, Math.sqrt(y * y + z * z)) * 180) / PI;

      const top = withTiming(
        interpolate(pitch, Platform.OS === 'ios' ? [-180, 0] : [0, -180], [
          -OFFSET / zIndex - OFFSET,
          OFFSET / zIndex - OFFSET,
        ]),
        { duration: 100 }
      );
      const left = withTiming(
        interpolate(roll, Platform.OS === 'ios' ? [90, -90] : [-90, 90], [
          (-OFFSET * 2) / zIndex - OFFSET,
          (OFFSET * 2) / zIndex - OFFSET,
        ]),
        { duration: 100 }
      );

      return {
        top,
        left,
      };
    });

    return (
      <Animated.View style={[styles.container, layerStyle]}>
        <TransparentVideo ref={ref} {...videoProps} style={styles.video} />
      </Animated.View>
    );
  }
);

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    width: Dimensions.get('window').width + OFFSET * 2,
    height: Dimensions.get('window').height + OFFSET * 2,
  },
  video: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
});

export default ParallaxVideo;
