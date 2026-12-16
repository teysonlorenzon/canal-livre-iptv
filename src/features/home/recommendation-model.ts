import type { Scalar, Tensor, Tensor1D } from '@tensorflow/tfjs-core';

import { FEATURE_DIMENSION, type TrainingExample } from './recommendation-features';

/** Quantas passadas de treino o modelo faz. */
const TRAINING_EPOCHS = 40;
/** Passo de aprendizado do Adam. */
const LEARNING_RATE = 0.2;
/** Médias móveis e estabilizador do Adam. */
const ADAM_BETA1 = 0.9;
const ADAM_BETA2 = 0.999;
const ADAM_EPSILON = 1e-7;
/** Penalidade que mantém os pesos pequenos (regularização L2). */
const L2_PENALTY = 0.001;
/** Quantos candidatos são pontuados por vez, para não estourar a memória da TV. */
const SCORING_BATCH_SIZE = 1000;
/** A cada quantas passadas o treino devolve o controle à tela. */
const EPOCHS_PER_PAUSE = 5;

/** Pesos do modelo e as médias móveis do Adam. */
interface ModelState {
  weights: Tensor1D;
  bias: Scalar;
  weightsMean: Tensor1D;
  weightsVariance: Tensor1D;
  biasMean: Scalar;
  biasVariance: Scalar;
}

/**
 * Tensores de um estado do modelo.
 * @param state Estado.
 * @returns Lista de tensores.
 */
const tensorsOf = (state: ModelState): Tensor[] => [
  state.weights,
  state.bias,
  state.weightsMean,
  state.weightsVariance,
  state.biasMean,
  state.biasVariance,
];

/**
 * Treina uma regressão logística (um peso por característica, mais um viés) com o TensorFlow.js
 * e devolve a probabilidade de o perfil querer assistir cada candidato. O gradiente da perda
 * (entropia cruzada ponderada mais penalidade L2) é calculado à mão, o que dispensa o registro de
 * gradientes do TensorFlow.js e mantém o pacote pequeno. O treino é dividido em pausas para o
 * controle remoto continuar respondendo.
 * @param examples Exemplos de treino (assistidos e não assistidos).
 * @param candidateCount Quantos títulos pontuar.
 * @param featuresAt Vetor de características do candidato numa posição.
 * @returns Probabilidade de cada candidato, na mesma ordem; vazio se o TensorFlow.js não carregou.
 */
export async function scoreCandidates(
  examples: TrainingExample[],
  candidateCount: number,
  featuresAt: (index: number) => number[],
): Promise<number[]> {
  const tf = window.tf;
  if (!tf || !examples.length || !candidateCount) return [];
  await tf.setBackend('cpu');
  await tf.ready();
  const features = tf.tensor2d(examples.map(example => example.features)),
    labels = tf.tensor1d(examples.map(example => example.label)),
    sampleWeights = tf.tensor1d(examples.map(example => example.weight)),
    totalWeight = examples.reduce((total, example) => total + example.weight, 0) || 1;
  let state: ModelState = {
    weights: tf.zeros([FEATURE_DIMENSION]),
    bias: tf.scalar(0),
    weightsMean: tf.zeros([FEATURE_DIMENSION]),
    weightsVariance: tf.zeros([FEATURE_DIMENSION]),
    biasMean: tf.scalar(0),
    biasVariance: tf.scalar(0),
  };
  try {
    for (let epoch = 1; epoch <= TRAINING_EPOCHS; epoch++) {
      const previous = state;
      state = tf.tidy(() => {
        const errors = tf.mul(
            tf.sub(tf.sigmoid(tf.add(tf.sum(tf.mul(features, previous.weights), 1), previous.bias)), labels),
            sampleWeights,
          ),
          weightsGradient = tf.add(
            tf.div(tf.squeeze(tf.matMul(tf.expandDims(errors, 0), features)), totalWeight),
            tf.mul(previous.weights, 2 * L2_PENALTY),
          ),
          biasGradient = tf.div(tf.sum(errors), totalWeight);
        const adamStep = <Shape extends Tensor>(
          parameter: Shape,
          gradient: Tensor,
          mean: Shape,
          variance: Shape,
        ): [Shape, Shape, Shape] => {
          const nextMean = tf.add<Shape>(tf.mul(mean, ADAM_BETA1), tf.mul(gradient, 1 - ADAM_BETA1)),
            nextVariance = tf.add<Shape>(tf.mul(variance, ADAM_BETA2), tf.mul(tf.square(gradient), 1 - ADAM_BETA2)),
            correctedMean = tf.div(nextMean, 1 - Math.pow(ADAM_BETA1, epoch)),
            correctedVariance = tf.div(nextVariance, 1 - Math.pow(ADAM_BETA2, epoch));
          const update = tf.mul(tf.div(correctedMean, tf.add(tf.sqrt(correctedVariance), ADAM_EPSILON)), LEARNING_RATE);
          return [tf.sub<Shape>(parameter, update), nextMean, nextVariance];
        };
        const [weights, weightsMean, weightsVariance] = adamStep(
            previous.weights,
            weightsGradient,
            previous.weightsMean,
            previous.weightsVariance,
          ),
          [bias, biasMean, biasVariance] = adamStep(previous.bias, biasGradient, previous.biasMean, previous.biasVariance);
        return {
          weights,
          bias,
          weightsMean,
          weightsVariance,
          biasMean,
          biasVariance,
        };
      });
      tensorsOf(previous).forEach(tensor => tensor.dispose());
      if (epoch % EPOCHS_PER_PAUSE === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    const scores: number[] = [];
    for (let first = 0; first < candidateCount; first += SCORING_BATCH_SIZE) {
      const batch = Array.from({ length: Math.min(SCORING_BATCH_SIZE, candidateCount - first) }, (_, offset) => featuresAt(first + offset));
      const probabilities = tf.tidy(() => tf.sigmoid(tf.add(tf.sum(tf.mul(tf.tensor2d(batch), state.weights), 1), state.bias)));
      scores.push(...(await probabilities.data()));
      probabilities.dispose();
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    return scores;
  } finally {
    [features, labels, sampleWeights, ...tensorsOf(state)].forEach(tensor => tensor.dispose());
  }
}
