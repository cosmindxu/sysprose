// BD: ordered / nonunique features: a value list with a repeat on a unique feature, and the modifiers on a [1] feature.
package ProbeBdOrdered {
    part def Car { attribute xs : Real [3] ordered nonunique = (1.0, 1.0, 2.0); attribute ys : Real [2] = (1.0, 1.0); }
}
