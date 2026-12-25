import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import splashMark from '../../assets/splash-mark.png';

type StartupSplashProps = {
  onFinish(): void;
};

export function StartupSplash({ onFinish }: StartupSplashProps) {
  const progress = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const orbit = useRef(new Animated.Value(0)).current;
  const floatValues = useRef([
    new Animated.Value(0),
    new Animated.Value(0),
    new Animated.Value(0),
  ]).current;

  useEffect(() => {
    const animation = Animated.sequence([
      Animated.spring(progress, {
        toValue: 1,
        damping: 14,
        stiffness: 150,
        mass: 0.9,
        useNativeDriver: true,
      }),
      Animated.delay(650),
      Animated.timing(progress, {
        toValue: 0,
        duration: 300,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]);
    const pulseAnimation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    const orbitAnimation = Animated.loop(
      Animated.timing(orbit, {
        toValue: 1,
        duration: 9000,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    const floatAnimations = floatValues.map((value, index) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(index * 180),
          Animated.timing(value, {
            toValue: 1,
            duration: 720,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(value, {
            toValue: 0,
            duration: 720,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
        ]),
      ),
    );

    animation.start(({ finished }) => {
      if (finished) onFinish();
    });
    pulseAnimation.start();
    orbitAnimation.start();
    floatAnimations.forEach((floatAnimation) => floatAnimation.start());

    return () => {
      animation.stop();
      pulseAnimation.stop();
      orbitAnimation.stop();
      floatAnimations.forEach((floatAnimation) => floatAnimation.stop());
    };
  }, [floatValues, onFinish, orbit, progress, pulse]);

  const logoScale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.72, 1],
  });
  const logoY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [18, 0],
  });
  const textOpacity = progress.interpolate({
    inputRange: [0, 0.65, 1],
    outputRange: [0, 0, 1],
  });
  const pulseScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.86, 1.2],
  });
  const pulseOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.32, 0],
  });
  const orbitRotation = orbit.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <Animated.View
      accessibilityLabel="Grocery Tracker is starting"
      accessibilityRole="progressbar"
      style={[styles.container, { opacity: progress }]}
    >
      <View style={styles.logoHalo}>
        <Animated.View
          style={[
            styles.pulseRing,
            {
              opacity: pulseOpacity,
              transform: [{ scale: pulseScale }],
            },
          ]}
        />
        <Animated.View
          style={[styles.orbit, { transform: [{ rotate: orbitRotation }] }]}
        />
        <Animated.Image
          source={splashMark}
          resizeMode="contain"
          style={[
            styles.logo,
            {
              opacity: progress,
              transform: [{ scale: logoScale }, { translateY: logoY }],
            },
          ]}
        />
        {foodItems.map(({ glyph, style }, index) => {
          const itemFloat = floatValues[index];
          if (!itemFloat) return null;
          const translateY = itemFloat.interpolate({
            inputRange: [0, 1],
            outputRange: [5, -7],
          });
          const scale = itemFloat.interpolate({
            inputRange: [0, 1],
            outputRange: [0.96, 1.04],
          });

          return (
            <Animated.View
              key={glyph}
              style={[
                styles.foodBadge,
                style,
                {
                  opacity: textOpacity,
                  transform: [{ translateY }, { scale }],
                },
              ]}
            >
              <Text style={styles.foodEmoji}>{glyph}</Text>
            </Animated.View>
          );
        })}
      </View>
      <Animated.View style={{ opacity: textOpacity, alignItems: 'center' }}>
        <Text style={styles.title}>Grocery Tracker</Text>
        <Text style={styles.subtitle}>A little more fresh, every day</Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    backgroundColor: '#174C3D',
    justifyContent: 'center',
    zIndex: 10,
  },
  logoHalo: {
    width: 260,
    height: 260,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 28,
    position: 'relative',
  },
  pulseRing: {
    ...StyleSheet.absoluteFillObject,
    borderColor: 'rgba(245, 243, 233, 0.5)',
    borderRadius: 130,
    borderWidth: 1,
  },
  orbit: {
    ...StyleSheet.absoluteFillObject,
    borderColor: 'rgba(245, 243, 233, 0.28)',
    borderRadius: 130,
    borderStyle: 'dashed',
    borderWidth: 1,
  },
  logo: {
    width: 176,
    height: 176,
  },
  foodBadge: {
    alignItems: 'center',
    backgroundColor: '#F5F3E9',
    borderColor: '#C6D9C7',
    borderRadius: 20,
    borderWidth: 1,
    height: 40,
    justifyContent: 'center',
    position: 'absolute',
    width: 40,
  },
  foodBadge1: {
    left: 10,
    top: 58,
  },
  foodBadge2: {
    right: 12,
    top: 24,
  },
  foodBadge3: {
    bottom: 24,
    right: 12,
  },
  foodEmoji: {
    fontSize: 21,
  },
  title: {
    color: '#F5F3E9',
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  subtitle: {
    color: '#C6D9C7',
    fontSize: 14,
    letterSpacing: 0.4,
    marginTop: 8,
  },
});

const foodItems = [
  { glyph: '🥬', style: styles.foodBadge1 },
  { glyph: '🥛', style: styles.foodBadge2 },
  { glyph: '🍗', style: styles.foodBadge3 },
];
