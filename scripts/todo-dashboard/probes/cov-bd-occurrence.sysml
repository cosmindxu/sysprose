// BD: occurrence features: timeslice / snapshot on a part; individual with timeslice of another's definition.
package ProbeBdOcc {
    part def Car;
    individual part def MyCar :> Car;
    individual part myCar : MyCar { timeslice t1 [1]; snapshot s0 [1]; }
}
