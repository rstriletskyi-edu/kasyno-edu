import { Injectable, inject, signal } from '@angular/core';
import { LocalStorageService } from './local-storage.service';

const SOUND_VOLUME_KEY = 'sound_effects_volume';
const SOUND_MUTED_KEY = 'sound_effects_muted';

@Injectable({ providedIn: 'root' })
export class SoundEffectsService {
  private readonly storage = inject(LocalStorageService);
  private audioContext: AudioContext | null = null;
  readonly volume = signal(this.loadVolume());
  readonly muted = signal(this.storage.getItem<boolean>(SOUND_MUTED_KEY) ?? false);

  setVolume(value: number): void {
    const volume = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
    this.volume.set(volume);
    this.storage.setItem(SOUND_VOLUME_KEY, volume);
    this.muted.set(volume === 0);
    this.storage.setItem(SOUND_MUTED_KEY, volume === 0);
  }

  toggleMute(): void {
    if (this.muted()) {
      if (this.volume() === 0) {
        this.volume.set(0.5);
        this.storage.setItem(SOUND_VOLUME_KEY, 0.5);
      }
      this.muted.set(false);
    } else {
      this.muted.set(true);
    }
    this.storage.setItem(SOUND_MUTED_KEY, this.muted());
  }

  activate(): void {
    const context = this.getContext();
    if (context?.state === 'suspended') {
      void context.resume().catch(() => undefined);
    }
  }

  rouletteSpin(): void {
    const context = this.getContext();
    if (!context) return;

    let delay = 0.04;
    for (let index = 0; index < 19; index++) {
      this.playTone(1050 - (index % 3) * 90, 0.025, 'square', delay);
      delay += 0.075 + index * 0.006;
    }
  }

  slotsSpin(): void {
    this.playTone(150, 0.42, 'sawtooth', 0, 420);
  }

  reelStop(): void {
    this.playTone(520, 0.09, 'triangle', 0, 210);
  }

  dealCard(delay = 0): void {
    this.playTone(980, 0.11, 'triangle', delay, 280);
  }

  drawFlashcard(): void {
    this.playTone(690, 0.08, 'sine', 0, 470);
    this.playTone(880, 0.09, 'sine', 0.07, 620);
  }

  correctAnswer(): void {
    this.playNotes([523, 659, 784]);
  }

  incorrectAnswer(): void {
    this.playNotes([330, 247]);
  }

  partialAnswer(): void {
    this.playNotes([440, 392]);
  }

  win(): void {
    this.playNotes([523, 659, 784, 1047]);
  }

  lose(): void {
    this.playNotes([392, 330, 262]);
  }

  private playNotes(frequencies: number[]): void {
    frequencies.forEach((frequency, index) => {
      this.playTone(frequency, 0.19, 'sine', index * 0.11);
    });
  }

  private playTone(
    frequency: number,
    duration: number,
    waveform: OscillatorType,
    delay: number,
    endFrequency = frequency,
  ): void {
    if (this.muted() || this.volume() === 0) return;
    const context = this.getContext();
    if (!context) return;

    const startTime = context.currentTime + delay;
    const endTime = startTime + duration;
    const oscillator = context.createOscillator();
    const gain = context.createGain();

    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(frequency, startTime);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), endTime);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.12 * this.volume(), startTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, endTime);

    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(startTime);
    oscillator.stop(endTime + 0.01);
    oscillator.addEventListener(
      'ended',
      () => {
        oscillator.disconnect();
        gain.disconnect();
      },
      { once: true },
    );
  }

  private getContext(): AudioContext | null {
    if (this.audioContext) return this.audioContext;
    if (typeof window === 'undefined' || !window.AudioContext) return null;

    try {
      this.audioContext = new window.AudioContext();
      return this.audioContext;
    } catch {
      return null;
    }
  }

  private loadVolume(): number {
    const storedVolume = this.storage.getItem<number>(SOUND_VOLUME_KEY);
    return storedVolume === null || !Number.isFinite(storedVolume)
      ? 0.5
      : Math.min(1, Math.max(0, storedVolume));
  }
}
